// ランダムパーティの選出（画面に依存しない部分）
// - 候補：選んだソフトの地方図鑑（追加コンテンツの図鑑を含めることもできる）
// - オプション
//     family      進化系統で1枠：同じ進化系統から2体選ばない。系統ごとに均等な確率で選ぶ
//     finalOnly   最終進化のみ：その図鑑の中でこれ以上進化しないものだけ
//     noLegendary 伝説・幻を除く
//     oneStarter  御三家は1体まで：最初にもらう3匹の系統からは1体だけ（ソフトに starters があるとき）
//     includeExtra 追加コンテンツの図鑑も含める
// - 同じ種族（図鑑No）は、オプションに関係なく2体選ばない

import { randomIndex, pickRandom } from './roulette.js';

export const defaultPartyOptions = {
  family: true,
  finalOnly: false,
  noLegendary: true,
  oneStarter: true,
  includeExtra: false,
};

// 候補の item を返す（並びは地方図鑑の順）
export function partyCandidates({ game, options, itemsById, species }) {
  const entries = [...game.entries, ...(options.includeExtra && game.extra ? game.extra.entries : [])];
  const items = entries.map((id) => itemsById.get(id)).filter(Boolean);
  const dexNos = new Set(items.map((item) => item.attributes.dexNo));
  // その図鑑の中で進化先がある種族（＝最終進化ではない）
  const hasEvolution = new Set();
  for (const dexNo of dexNos) {
    const from = species[dexNo]?.from;
    if (from && dexNos.has(from)) hasEvolution.add(from);
  }
  return items.filter((item) => {
    const info = species[item.attributes.dexNo] ?? {};
    if (options.noLegendary && (info.legendary || info.mythical)) return false;
    if (options.finalOnly && hasEvolution.has(item.attributes.dexNo)) return false;
    return true;
  });
}

function familyOf(item, species) {
  return species[item.attributes.dexNo]?.family ?? `dex${item.attributes.dexNo}`;
}

// 選べなくなった御三家の系統：members に御三家がいれば、同じ組の他の2系統
function blockedStarterFamilies({ members, starters, species }) {
  const blocked = new Set();
  const usedFamilies = new Set(members.map((item) => familyOf(item, species)));
  for (const group of starters ?? []) {
    const families = group.map((dexNo) => species[dexNo]?.family ?? `dex${dexNo}`);
    const chosen = families.find((family) => usedFamilies.has(family));
    if (chosen === undefined) continue;
    for (const family of families) if (family !== chosen) blocked.add(family);
  }
  return blocked;
}

// members と被らない候補から1体選ぶ（avoid は「できれば選ばない」item。引き直しで同じものを避ける）
export function pickMember({ candidates, members, options, species, starters = null, avoid = null }) {
  const usedDexNos = new Set(members.map((item) => item.attributes.dexNo));
  const usedFamilies = new Set(members.map((item) => familyOf(item, species)));
  const blockedFamilies = options.oneStarter ? blockedStarterFamilies({ members, starters, species }) : new Set();
  let pool = candidates.filter((item) => !usedDexNos.has(item.attributes.dexNo)
    && !(options.family && usedFamilies.has(familyOf(item, species)))
    && !blockedFamilies.has(familyOf(item, species)));
  if (avoid && pool.some((item) => item !== avoid)) pool = pool.filter((item) => item !== avoid);
  if (pool.length === 0) return null;
  if (!options.family) return pickRandom(pool);
  // 系統を均等に選んでから、その系統の中で1体選ぶ（イーブイ系のように数が多い系統に偏らない）
  const byFamily = new Map();
  for (const item of pool) {
    const family = familyOf(item, species);
    if (!byFamily.has(family)) byFamily.set(family, []);
    byFamily.get(family).push(item);
  }
  const families = [...byFamily.values()];
  return pickRandom(families[randomIndex(families.length)]);
}

export function pickParty({ candidates, options, species, starters, size }) {
  const members = [];
  while (members.length < size) {
    const item = pickMember({ candidates, members, options, species, starters });
    if (!item) break;
    members.push(item);
  }
  return members;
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
        options: { ...defaultPartyOptions, ...(saved.party.options ?? {}) },
        members: saved.party.members.filter((id) => typeof id === 'string'),
        at: typeof saved.party.at === 'number' ? saved.party.at : null,
      }
      : null;
    return {
      gameId: typeof saved.gameId === 'string' ? saved.gameId : null,
      options: { ...defaultPartyOptions, ...(saved.options ?? {}) },
      party,
    };
  } catch {
    return { gameId: null, options: { ...defaultPartyOptions }, party: null };
  }
}

export function savePartyState(workId, state) {
  try {
    localStorage.setItem(storageKeyPrefix + workId, JSON.stringify(state));
  } catch {
    // 保存できない環境（プライベートブラウズ等）では保存しない
  }
}
