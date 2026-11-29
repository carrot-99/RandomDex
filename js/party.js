// ランダムパーティの選出（画面に依存しない部分）
// - 候補：選んだソフトの地方図鑑（追加コンテンツの図鑑を含めることもできる）
// - タイプはそのソフトの世代のタイプで判定する（例：第5世代までのピッピはノーマル）
// - オプション
//     family       進化系統で1枠：同じ進化系統から2体選ばない。系統ごとに均等な確率で選ぶ
//     finalOnly    最終進化のみ：その図鑑の中でこれ以上進化しないものだけ
//     includeExtra 追加コンテンツの図鑑も含める
//     starterRule  御三家（ソフトに starters があるとき）
//                    any 制限なし ／ max1 1組から1体まで ／ exactly1 必ず1体（1組から1体まで）
//     legendRule   伝説・幻  exclude 含めない ／ max1 1体まで ／ any 制限なし
//     types        選んだタイプ（複数可）
//     typeRule     only     選んだタイプのどれかを持つポケモンだけを候補にする
//                  required 選んだタイプごとに、少なくとも1体はそのタイプを入れる
// - 同じ種族（図鑑No）は、オプションに関係なく2体選ばない
// - 「必ず入れる」条件（御三家の必ず1体・タイプの1体以上）は先に1体ずつ満たし、残りを自由に選ぶ。
//   最後に並びを混ぜるので、条件で選ばれた枠の位置は決まっていない

import { randomIndex, pickRandom } from './roulette.js';

export const defaultPartyOptions = {
  family: true,
  finalOnly: false,
  includeExtra: false,
  starterRule: 'max1',
  legendRule: 'exclude',
  types: [],
  typeRule: 'only',
};

const ruleValues = {
  starterRule: ['any', 'max1', 'exactly1'],
  legendRule: ['exclude', 'max1', 'any'],
  typeRule: ['only', 'required'],
};

// 保存された設定を今の形にそろえる（以前の noLegendary・oneStarter も読み替える）
export function normalizePartyOptions(saved) {
  const options = { ...defaultPartyOptions };
  if (!saved || typeof saved !== 'object') return options;
  for (const key of ['family', 'finalOnly', 'includeExtra']) {
    if (typeof saved[key] === 'boolean') options[key] = saved[key];
  }
  if (typeof saved.noLegendary === 'boolean') options.legendRule = saved.noLegendary ? 'exclude' : 'any';
  if (typeof saved.oneStarter === 'boolean') options.starterRule = saved.oneStarter ? 'max1' : 'any';
  for (const [key, values] of Object.entries(ruleValues)) {
    if (values.includes(saved[key])) options[key] = saved[key];
  }
  if (Array.isArray(saved.types)) options.types = saved.types.filter((type) => typeof type === 'string');
  return options;
}

// ---------------------------------------------------------------------------
// ソフトの世代に合わせた item
// ---------------------------------------------------------------------------

const itemCache = new WeakMap(); // item -> Map(generation -> item)

// 昔のタイプがあるポケモンは、タイプだけ差し替えた item を返す（詳細画面は今の item を使う）
export function itemForGame(item, game, species) {
  const pastTypes = species[item.attributes.dexNo]?.pastTypes;
  if (!pastTypes || item.id !== String(item.attributes.dexNo).padStart(4, '0')) return item;
  const past = pastTypes.find((entry) => game.generation <= entry.untilGen);
  if (!past) return item;
  if (!itemCache.has(item)) itemCache.set(item, new Map());
  const cache = itemCache.get(item);
  if (!cache.has(game.generation)) {
    cache.set(game.generation, { ...item, attributes: { ...item.attributes, types: past.types } });
  }
  return cache.get(game.generation);
}

const typesOf = (item) => item.attributes.types ?? [];

// ---------------------------------------------------------------------------
// 候補と条件
// ---------------------------------------------------------------------------

const isLegend = (item, species) => {
  const info = species[item.attributes.dexNo] ?? {};
  return Boolean(info.legendary || info.mythical);
};

function familyOf(item, species) {
  return species[item.attributes.dexNo]?.family ?? `dex${item.attributes.dexNo}`;
}

function starterFamilyGroups(game, species) {
  return (game.starters ?? []).map((group) => group.map((dexNo) => species[dexNo]?.family ?? `dex${dexNo}`));
}

// 候補の item を返す（並びは地方図鑑の順。タイプはそのソフトの世代のもの）
export function partyCandidates({ game, options, itemsById, species }) {
  const entries = [...game.entries, ...(options.includeExtra && game.extra ? game.extra.entries : [])];
  const items = entries.map((id) => itemsById.get(id)).filter(Boolean).map((item) => itemForGame(item, game, species));
  const dexNos = new Set(items.map((item) => item.attributes.dexNo));
  // その図鑑の中で進化先がある種族（＝最終進化ではない）
  const hasEvolution = new Set();
  for (const dexNo of dexNos) {
    const from = species[dexNo]?.from;
    if (from && dexNos.has(from)) hasEvolution.add(from);
  }
  const onlyTypes = options.typeRule === 'only' && options.types.length ? new Set(options.types) : null;
  return items.filter((item) => {
    if (options.legendRule === 'exclude' && isLegend(item, species)) return false;
    if (options.finalOnly && hasEvolution.has(item.attributes.dexNo)) return false;
    if (onlyTypes && !typesOf(item).some((type) => onlyTypes.has(type))) return false;
    return true;
  });
}

// 「必ず入れる」条件の一覧：{ label, test(item) }
export function partyRequirements({ game, options, species }) {
  const requirements = [];
  const starterFamilies = starterFamilyGroups(game, species).flat();
  if (options.starterRule === 'exactly1' && starterFamilies.length) {
    requirements.push({ label: '御三家', test: (item) => starterFamilies.includes(familyOf(item, species)) });
  }
  if (options.typeRule === 'required') {
    for (const type of options.types) {
      requirements.push({ label: `${type}タイプ`, test: (item) => typesOf(item).includes(type) });
    }
  }
  return requirements;
}

// members が満たしていない条件
export function unmetRequirements(requirements, members) {
  return requirements.filter((requirement) => !members.some((item) => requirement.test(item)));
}

// members と一緒に入れられる候補（同じ種族・同じ系統・御三家の組・伝説の数の制限）
function availableItems({ candidates, members, options, game, species }) {
  const usedDexNos = new Set(members.map((item) => item.attributes.dexNo));
  const usedFamilies = new Set(members.map((item) => familyOf(item, species)));
  const blockedFamilies = new Set();
  if (options.starterRule !== 'any') {
    // 御三家の組から1体選んでいたら、同じ組の他の系統は選べない
    for (const families of starterFamilyGroups(game, species)) {
      const chosen = families.find((family) => usedFamilies.has(family));
      if (chosen === undefined) continue;
      for (const family of families) if (family !== chosen) blockedFamilies.add(family);
    }
  }
  const legendFull = options.legendRule === 'max1' && members.some((item) => isLegend(item, species));
  return candidates.filter((item) => {
    const family = familyOf(item, species);
    if (usedDexNos.has(item.attributes.dexNo)) return false;
    if (options.family && usedFamilies.has(family)) return false;
    if (blockedFamilies.has(family)) return false;
    if (legendFull && isLegend(item, species)) return false;
    return true;
  });
}

// 候補から1体選ぶ。family のときは系統を均等に選んでから、その中で1体（イーブイ系のように数が多い系統に偏らない）
function pickFrom(pool, options, species) {
  if (pool.length === 0) return null;
  if (!options.family) return pickRandom(pool);
  const byFamily = new Map();
  for (const item of pool) {
    const family = familyOf(item, species);
    if (!byFamily.has(family)) byFamily.set(family, []);
    byFamily.get(family).push(item);
  }
  const families = [...byFamily.values()];
  return pickRandom(families[randomIndex(families.length)]);
}

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * パーティを選ぶ。満たせなかった条件は unmet に入る
 * @returns {{ members: object[], unmet: { label: string }[] }}
 */
export function pickParty({ candidates, options, game, species, size }) {
  const requirements = partyRequirements({ game, options, species });
  const members = [];
  const failed = new Set();
  // 条件を1つずつ（順番は無作為に）満たす
  for (const requirement of shuffle(requirements)) {
    if (members.length >= size) break;
    if (members.some((item) => requirement.test(item))) continue;
    const pool = availableItems({ candidates, members, options, game, species }).filter((item) => requirement.test(item));
    const item = pickFrom(pool, options, species);
    if (item) members.push(item);
    else failed.add(requirement);
  }
  while (members.length < size) {
    const item = pickFrom(availableItems({ candidates, members, options, game, species }), options, species);
    if (!item) break;
    members.push(item);
  }
  return { members: shuffle(members), unmet: unmetRequirements(requirements, members) };
}

/**
 * 1体だけ選び直す。他のメンバーで足りなくなる条件があれば、それを満たすものから選ぶ
 * current はできるだけ避ける（同じものが出ないように）
 */
export function pickReplacement({ candidates, others, current, options, game, species }) {
  const missing = unmetRequirements(partyRequirements({ game, options, species }), others);
  let pool = availableItems({ candidates, members: others, options, game, species });
  if (missing.length) {
    // できるだけ多くの条件を満たすものに絞る
    const score = (item) => missing.filter((requirement) => requirement.test(item)).length;
    const best = Math.max(0, ...pool.map(score));
    if (best > 0) pool = pool.filter((item) => score(item) === best);
  }
  const withoutCurrent = pool.filter((item) => item.id !== current?.id);
  return pickFrom(withoutCurrent.length ? withoutCurrent : pool, options, species);
}

// ---------------------------------------------------------------------------
// 保存（作品ごと。キーは必ず RandomDex_ で始める）
//   { gameId, options, party: { gameId, options, members: [itemId...], at } | null }
//   gameId・options は今の設定、party は最後に選んだパーティ（選んだときの設定も持つ）
// ---------------------------------------------------------------------------

const storageKeyPrefix = 'RandomDex_party_';

export function loadPartyState(workId) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKeyPrefix + workId) ?? 'null') ?? {};
    const party = saved.party && Array.isArray(saved.party.members)
      ? {
        gameId: String(saved.party.gameId ?? ''),
        options: normalizePartyOptions(saved.party.options),
        members: saved.party.members.filter((id) => typeof id === 'string'),
        at: typeof saved.party.at === 'number' ? saved.party.at : null,
      }
      : null;
    return {
      gameId: typeof saved.gameId === 'string' ? saved.gameId : null,
      options: normalizePartyOptions(saved.options),
      party,
    };
  } catch {
    return { gameId: null, options: normalizePartyOptions(null), party: null };
  }
}

export function savePartyState(workId, state) {
  try {
    localStorage.setItem(storageKeyPrefix + workId, JSON.stringify(state));
  } catch {
    // 保存できない環境（プライベートブラウズ等）では保存しない
  }
}
