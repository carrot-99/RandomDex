// ランダムパーティ用のデータ works/pokemon/party.json を PokeAPI から生成するスクリプト
// 使い方: node scripts/pokemon/buildParty.mjs
//   --refresh  キャッシュを無視して取得し直す
//   --mirror   pokeapi.co の代わりに GitHub の PokeAPI/api-data（静的ミラー）から取得する
//
// works/pokemon/items.json を先に作っておくこと（地方図鑑の種族を items の id に対応させるため）。
// 取得結果は scripts/pokemon/.cache/ に保存する（コミットしない）。
//
// party.json の形
//   games[]  : { id, name, generation, dexLabel, entries: [itemId...], starters?: [[図鑑No...]], extra?: { label, entries } }
//              entries は地方図鑑の並び順。extra は追加コンテンツの図鑑（本編に無い分だけ）
//              starters は御三家の組
//   species  : { <図鑑No>: { family, from?, legendary?, mythical?, pastTypes? } }
//              family は進化系統（evolution-chain の id）、from は進化前の図鑑No
//              pastTypes は昔のタイプ [{ untilGen, types }]（例：ピッピは第5世代まで ノーマル）。既定の姿のみ

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '../..');
const cacheDir = path.join(scriptDir, '.cache');
const itemsPath = path.join(rootDir, 'works/pokemon/items.json');
const outputPath = path.join(rootDir, 'works/pokemon/party.json');

const refresh = process.argv.includes('--refresh');
const useMirror = process.argv.includes('--mirror');
const apiRoot = useMirror ? 'https://raw.githubusercontent.com/PokeAPI/api-data/master/data' : 'https://pokeapi.co';
const requestIntervalMs = useMirror ? 10 : 60;

// ---------------------------------------------------------------------------
// 対象ソフト（発売順）。dexes は本編の地方図鑑、extraDexes は追加コンテンツの図鑑
// regionalForm：その図鑑ではこのリージョンフォームの姿で表示する（items の id の接尾辞）
// starters：最初にもらう3匹（御三家）の図鑑No。1回の冒険では1組から1匹しか選べない
//   ピカチュウ版・Let's Go は御三家を全部もらえるので書かない。X・Y はカロスとカントーの2組
// 図鑑の無いソフト（コロシアム・XD）と、旅の無いソフト（Champions）は対象外
// ---------------------------------------------------------------------------

const gameList = [
  { id: 'red-green', name: '赤・緑', generation: 1, dexLabel: 'カントー図鑑', dexes: ['kanto'], starters: [[1, 4, 7]] },
  { id: 'blue', name: '青', generation: 1, dexLabel: 'カントー図鑑', dexes: ['kanto'], starters: [[1, 4, 7]] },
  { id: 'yellow', name: 'ピカチュウ', generation: 1, dexLabel: 'カントー図鑑', dexes: ['kanto'] },
  { id: 'gold-silver', name: '金・銀', generation: 2, dexLabel: 'ジョウト図鑑', dexes: ['original-johto'], starters: [[152, 155, 158]] },
  { id: 'crystal', name: 'クリスタル', generation: 2, dexLabel: 'ジョウト図鑑', dexes: ['original-johto'], starters: [[152, 155, 158]] },
  { id: 'ruby-sapphire', name: 'ルビー・サファイア', generation: 3, dexLabel: 'ホウエン図鑑', dexes: ['hoenn'], starters: [[252, 255, 258]] },
  { id: 'firered-leafgreen', name: 'ファイアレッド・リーフグリーン', generation: 3, dexLabel: 'カントー図鑑', dexes: ['kanto'], starters: [[1, 4, 7]] },
  { id: 'emerald', name: 'エメラルド', generation: 3, dexLabel: 'ホウエン図鑑', dexes: ['hoenn'], starters: [[252, 255, 258]] },
  { id: 'diamond-pearl', name: 'ダイヤモンド・パール', generation: 4, dexLabel: 'シンオウ図鑑', dexes: ['original-sinnoh'], starters: [[387, 390, 393]] },
  { id: 'platinum', name: 'プラチナ', generation: 4, dexLabel: 'シンオウ図鑑', dexes: ['extended-sinnoh'], starters: [[387, 390, 393]] },
  { id: 'heartgold-soulsilver', name: 'ハートゴールド・ソウルシルバー', generation: 4, dexLabel: 'ジョウト図鑑', dexes: ['updated-johto'], starters: [[152, 155, 158]] },
  { id: 'black-white', name: 'ブラック・ホワイト', generation: 5, dexLabel: 'イッシュ図鑑', dexes: ['original-unova'], starters: [[495, 498, 501]] },
  { id: 'black-2-white-2', name: 'ブラック2・ホワイト2', generation: 5, dexLabel: 'イッシュ図鑑', dexes: ['updated-unova'], starters: [[495, 498, 501]] },
  { id: 'x-y', name: 'X・Y', generation: 6, dexLabel: 'カロス図鑑（セントラル・コースト・マウンテン）', dexes: ['kalos-central', 'kalos-coastal', 'kalos-mountain'], starters: [[650, 653, 656], [1, 4, 7]] },
  { id: 'omega-ruby-alpha-sapphire', name: 'オメガルビー・アルファサファイア', generation: 6, dexLabel: 'ホウエン図鑑', dexes: ['updated-hoenn'], starters: [[252, 255, 258]] },
  { id: 'sun-moon', name: 'サン・ムーン', generation: 7, dexLabel: 'アローラ図鑑', dexes: ['original-alola'], starters: [[722, 725, 728]], regionalForm: 'alola' },
  { id: 'ultra-sun-ultra-moon', name: 'ウルトラサン・ウルトラムーン', generation: 7, dexLabel: 'アローラ図鑑', dexes: ['updated-alola'], starters: [[722, 725, 728]], regionalForm: 'alola' },
  { id: 'lets-go', name: "Let's Go! ピカチュウ・Let's Go! イーブイ", generation: 7, dexLabel: 'カントー図鑑', dexes: ['letsgo-kanto'] },
  {
    id: 'sword-shield', name: 'ソード・シールド', generation: 8, dexLabel: 'ガラル図鑑', dexes: ['galar'], starters: [[810, 813, 816]], regionalForm: 'galar',
    extra: { label: '鎧の孤島・冠の雪原', dexes: ['isle-of-armor', 'crown-tundra'] },
  },
  { id: 'brilliant-diamond-shining-pearl', name: 'ブリリアントダイヤモンド・シャイニングパール', generation: 8, dexLabel: 'シンオウ図鑑', dexes: ['original-sinnoh'], starters: [[387, 390, 393]] },
  { id: 'legends-arceus', name: 'Pokémon LEGENDS アルセウス', generation: 8, dexLabel: 'ヒスイ図鑑', dexes: ['hisui'], starters: [[722, 155, 501]], regionalForm: 'hisui' },
  {
    id: 'scarlet-violet', name: 'スカーレット・バイオレット', generation: 9, dexLabel: 'パルデア図鑑', dexes: ['paldea'], starters: [[906, 909, 912]], regionalForm: 'paldea',
    extra: { label: '碧の仮面・藍の円盤', dexes: ['kitakami', 'blueberry'] },
  },
  {
    id: 'legends-za', name: 'Pokémon LEGENDS Z-A', generation: 9, dexLabel: 'ミアレ図鑑', dexes: ['lumiose-city'], starters: [[152, 498, 158]],
    extra: { label: 'M次元ラッシュ', dexes: ['hyperspace'] },
  },
];

// リージョンフォームの姿が複数あるときに使う姿（無ければ id の並びで最初のもの）
const regionalFormOverrides = {
  paldea: { 128: '0128-paldea-combat-breed' },
};

// ---------------------------------------------------------------------------
// 取得（キャッシュ付き・順番に間隔を空けて取得）
// ---------------------------------------------------------------------------

let lastRequestAt = 0;
let networkCount = 0;

// "/api/v2/pokedex/2/" や "https://pokeapi.co/api/v2/pokedex/2/" を取得先の URL にする
function resolveUrl(ref) {
  const apiPath = ref.replace(/^https?:\/\/[^/]+/, '').replace(/^\/?/, '/');
  if (!useMirror) return `${apiRoot}${apiPath}`;
  // ミラーはクエリ（?limit=）を受け付けず、一覧も全件入っている
  return `${apiRoot}${apiPath.replace(/\?.*$/, '').replace(/\/?$/, '/')}index.json`;
}

function cacheFileFor(url, ref) {
  // ミラーから取得しても pokeapi.co から取得したときと同じキャッシュファイル名にする
  const canonical = useMirror ? `https://pokeapi.co${ref}` : url;
  const key = canonical.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9.-]+/g, '_');
  return path.join(cacheDir, `${key}.json`);
}

async function api(ref) {
  const url = resolveUrl(ref);
  const cacheFile = cacheFileFor(url, ref.replace(/^https?:\/\/[^/]+/, ''));
  if (!refresh && existsSync(cacheFile)) return JSON.parse(await readFile(cacheFile, 'utf8'));
  const wait = lastRequestAt + requestIntervalMs - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));

  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      lastRequestAt = Date.now();
      const response = await fetch(url, { headers: { 'User-Agent': 'RandomDex-buildParty' } });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`);
      const json = await response.json();
      await writeFile(cacheFile, JSON.stringify(json));
      networkCount += 1;
      if (networkCount % 100 === 0) console.log(`  …${networkCount}件取得`);
      return json;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

const typeNameJa = {
  normal: 'ノーマル', fire: 'ほのお', water: 'みず', electric: 'でんき', grass: 'くさ', ice: 'こおり',
  fighting: 'かくとう', poison: 'どく', ground: 'じめん', flying: 'ひこう', psychic: 'エスパー', bug: 'むし',
  rock: 'いわ', ghost: 'ゴースト', dragon: 'ドラゴン', dark: 'あく', steel: 'はがね', fairy: 'フェアリー',
};

const idOf = (url) => Number(url.match(/(\d+)\/?$/)[1]);
const pad4 = (number) => String(number).padStart(4, '0');

// ---------------------------------------------------------------------------
// 本体
// ---------------------------------------------------------------------------

async function main() {
  await mkdir(cacheDir, { recursive: true });
  const items = JSON.parse(await readFile(itemsPath, 'utf8'));
  const itemIds = new Set(items.map((item) => item.id));
  const firstIdByDexNo = new Map();
  for (const item of items) if (!firstIdByDexNo.has(item.attributes.dexNo)) firstIdByDexNo.set(item.attributes.dexNo, item.id);

  console.log('図鑑を取得中…');
  const dexRefs = new Map((await api('/api/v2/pokedex/?limit=100')).results.map((ref) => [ref.name, ref.url]));
  const dexCache = new Map();
  async function dexNosOf(dexNames) {
    const dexNos = [];
    for (const name of dexNames) {
      if (!dexRefs.has(name)) throw new Error(`図鑑 ${name} が PokeAPI にありません`);
      if (!dexCache.has(name)) {
        const dex = await api(dexRefs.get(name));
        const entries = [...dex.pokemon_entries].sort((a, b) => a.entry_number - b.entry_number);
        dexCache.set(name, entries.map((entry) => idOf(entry.pokemon_species.url)));
      }
      for (const dexNo of dexCache.get(name)) if (!dexNos.includes(dexNo)) dexNos.push(dexNo);
    }
    return dexNos;
  }

  const warnings = [];
  function itemIdFor(dexNo, regionalForm) {
    if (regionalForm) {
      const override = regionalFormOverrides[regionalForm]?.[dexNo];
      if (override && itemIds.has(override)) return override;
      const prefix = `${pad4(dexNo)}-${regionalForm}`;
      const regional = items.find((item) => item.id === prefix || item.id.startsWith(`${prefix}-`));
      if (regional) return regional.id;
    }
    if (itemIds.has(pad4(dexNo))) return pad4(dexNo);
    const fallback = firstIdByDexNo.get(dexNo);
    if (!fallback) warnings.push(`図鑑No ${dexNo} が items.json にありません`);
    return fallback;
  }

  const games = [];
  const usedDexNos = new Set();
  for (const game of gameList) {
    const dexNos = await dexNosOf(game.dexes);
    const entry = {
      id: game.id,
      name: game.name,
      generation: game.generation,
      dexLabel: game.dexLabel,
      entries: dexNos.map((dexNo) => itemIdFor(dexNo, game.regionalForm)).filter(Boolean),
    };
    if (game.starters) entry.starters = game.starters;
    dexNos.forEach((dexNo) => usedDexNos.add(dexNo));
    if (game.extra) {
      const extraDexNos = (await dexNosOf(game.extra.dexes)).filter((dexNo) => !dexNos.includes(dexNo));
      extraDexNos.forEach((dexNo) => usedDexNos.add(dexNo));
      entry.extra = { label: game.extra.label, entries: extraDexNos.map((dexNo) => itemIdFor(dexNo, game.regionalForm)).filter(Boolean) };
    }
    games.push(entry);
    console.log(`  ${game.name}: ${entry.entries.length}匹${entry.extra ? ` ＋追加 ${entry.extra.entries.length}匹` : ''}`);
  }

  console.log(`種族 ${usedDexNos.size} 件の進化・伝説・昔のタイプを取得中…`);
  const species = {};
  for (const dexNo of [...usedDexNos].sort((a, b) => a - b)) {
    const data = await api(`/api/v2/pokemon-species/${dexNo}/`);
    const info = { family: data.evolution_chain ? idOf(data.evolution_chain.url) : -dexNo };
    if (data.evolves_from_species) info.from = idOf(data.evolves_from_species.url);
    if (data.is_legendary) info.legendary = true;
    if (data.is_mythical) info.mythical = true;
    const defaultVariety = data.varieties.find((variety) => variety.is_default);
    const pokemon = defaultVariety ? await api(defaultVariety.pokemon.url) : null;
    if (pokemon?.past_types?.length) {
      info.pastTypes = pokemon.past_types
        .map((past) => ({
          untilGen: idOf(past.generation.url),
          types: [...past.types].sort((a, b) => a.slot - b.slot).map((entry) => typeNameJa[entry.type.name] ?? entry.type.name),
        }))
        .sort((a, b) => a.untilGen - b.untilGen);
    }
    species[dexNo] = info;
  }

  const lines = [
    '{',
    '"games": [',
    games.map((game) => JSON.stringify(game)).join(',\n'),
    '],',
    '"species": {',
    Object.entries(species).map(([dexNo, info]) => `${JSON.stringify(dexNo)}:${JSON.stringify(info)}`).join(',\n'),
    '}',
    '}',
  ];
  await writeFile(outputPath, `${lines.join('\n')}\n`);
  for (const warning of warnings) console.warn(`⚠ ${warning}`);
  console.log(`完了: ${games.length} 作品・${usedDexNos.size} 種族を出力（ネットワーク取得 ${networkCount} 件）`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
