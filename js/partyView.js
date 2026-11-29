// ランダムパーティ画面
// - ソフトとオプションを選び、「パーティを選ぶ」で6体をシルエットから1体ずつ順に決める
// - 各枠の「引き直す」でその1体だけ選び直せる（残りの5体と同じ条件で選ぶ）
// - 最後に選んだパーティと設定はブラウザに保存し、次に開いたときもそのまま表示する
// - 枠をタップすると詳細画面を開く（app.js が itemLink のクリックを受け取る）

import { preloadImage, pickRandom } from './roulette.js';
import { renderFieldValue } from './detailView.js';
import { resolveListFields } from './listView.js';
import { partyCandidates, pickParty, pickMember, loadPartyState, savePartyState } from './party.js';

const tickIntervalMs = 90;
const preloadCount = 24;
// シャッフルを始めてから1体目を出すまで、と1体ずつ出す間隔
const firstRevealMs = 700;
const revealIntervalMs = 320;
const rerollShuffleMs = 600;
const finalImageTimeoutMs = 4000;

const optionDefinitions = [
  { key: 'family', label: '進化系統で1枠' },
  { key: 'finalOnly', label: '最終進化のみ' },
  { key: 'noLegendary', label: '伝説・幻を除く' },
  { key: 'oneStarter', label: '御三家は1体まで', startersOnly: true },
  { key: 'includeExtra', label: '追加コンテンツ', extraOnly: true },
];

const timeFormat = new Intl.DateTimeFormat('ja-JP', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.root 画面の中身を入れる要素
 * @param {HTMLButtonElement} options.button 画面下部の「パーティを選ぶ」ボタン
 * @param {object} options.workConfig
 * @param {Map<string, object>} options.itemsById
 * @param {{ games: object[], species: object }} options.partyData works/<作品>/party.json
 * @param {(busy: boolean) => void} options.onBusyChange 抽選中は画面切り替えなどを止めてもらう
 */
export function createPartyView({ root, button, workConfig, itemsById, partyData, onBusyChange }) {
  const size = workConfig.party?.size ?? 6;
  const { games, species } = partyData;
  const gamesById = new Map(games.map((game) => [game.id, game]));
  const fields = resolveListFields(workConfig);
  const saved = loadPartyState(workConfig.workId);
  const settings = {
    gameId: gamesById.has(saved.gameId) ? saved.gameId : games[0].id,
    options: saved.options,
  };
  let party = saved.party && gamesById.has(saved.party.gameId) ? saved.party : null;
  let busy = false;

  // --- 設定 ---
  const settingsArea = createElement('section', 'partySettings');
  const gameLabel = createElement('label', 'partyField');
  gameLabel.append(createElement('span', 'filterLabel', 'ソフト'));
  const gameSelect = createElement('select', 'partyGameSelect');
  for (const game of games) {
    const option = createElement('option', '', game.name);
    option.value = game.id;
    gameSelect.append(option);
  }
  gameLabel.append(gameSelect);
  const optionLabel = createElement('h3', 'filterLabel', 'オプション');
  const optionList = createElement('div', 'filterOptions');
  const optionButtons = [];
  for (const definition of optionDefinitions) {
    const optionButton = createElement('button', 'filterChip', definition.label);
    optionButton.type = 'button';
    optionButton.addEventListener('click', () => {
      settings.options = { ...settings.options, [definition.key]: !settings.options[definition.key] };
      saveState();
      renderSettings();
    });
    optionButtons.push({ definition, button: optionButton });
    optionList.append(optionButton);
  }
  const candidateCount = createElement('p', 'partyCandidateCount');
  settingsArea.append(gameLabel, optionLabel, optionList, candidateCount);

  // --- パーティ ---
  const partyHeader = createElement('div', 'partyHeader');
  const partyTitle = createElement('h2', 'partyTitle');
  const partyMeta = createElement('p', 'partyMeta');
  partyHeader.append(partyTitle, partyMeta);
  const list = createElement('ul', 'partyGrid');
  const note = createElement('p', 'partyNote');
  root.append(settingsArea, partyHeader, list, note);

  gameSelect.addEventListener('change', () => {
    settings.gameId = gameSelect.value;
    saveState();
    renderSettings();
  });

  function saveState() {
    savePartyState(workConfig.workId, { ...settings, party });
  }

  function candidatesFor(gameId, options) {
    const game = gamesById.get(gameId);
    return game ? partyCandidates({ game, options, itemsById, species }) : [];
  }

  function renderSettings() {
    const game = gamesById.get(settings.gameId);
    gameSelect.value = settings.gameId;
    for (const { definition, button: optionButton } of optionButtons) {
      const visible = (!definition.extraOnly || Boolean(game.extra)) && (!definition.startersOnly || Boolean(game.starters));
      optionButton.hidden = !visible;
      if (definition.extraOnly && game.extra) optionButton.textContent = `${definition.label}（${game.extra.label}）`;
      const selected = Boolean(settings.options[definition.key]);
      optionButton.classList.toggle('isSelected', selected);
      optionButton.setAttribute('aria-pressed', String(selected));
    }
    const count = candidatesFor(settings.gameId, settings.options).length;
    const extraText = settings.options.includeExtra && game.extra ? `＋${game.extra.label}` : '';
    candidateCount.textContent = `候補 ${count}匹（${game.dexLabel}${extraText}）`;
    candidateCount.classList.toggle('isZero', count === 0);
    updateButton();
  }

  function updateButton() {
    const count = candidatesFor(settings.gameId, settings.options).length;
    button.textContent = party?.members.length ? '選び直す' : 'パーティを選ぶ';
    button.disabled = busy || count === 0;
  }

  function setBusy(value) {
    busy = value;
    gameSelect.disabled = value;
    for (const { button: optionButton } of optionButtons) optionButton.disabled = value;
    for (const rerollButton of list.querySelectorAll('.partyReroll')) rerollButton.disabled = value;
    list.classList.toggle('isBusy', value);
    updateButton();
    onBusyChange(value);
  }

  // --- 枠 ---
  function createSlot() {
    const slot = createElement('li', 'partySlot');
    const link = createElement('a', 'itemLink partyLink');
    const frame = createElement('span', 'partyImageFrame');
    const placeholder = createElement('span', 'partyPlaceholder', '？');
    const image = createElement('img', 'partyImage');
    image.alt = '';
    image.draggable = false;
    image.hidden = true;
    image.addEventListener('error', () => {
      image.hidden = true;
      placeholder.hidden = false;
    });
    frame.append(placeholder, image);
    const names = createElement('span', 'partyNames');
    const name = createElement('span', 'partyName');
    const subName = createElement('span', 'partySubName');
    names.append(name, subName);
    const extra = createElement('span', 'partyFields');
    link.append(frame, names, extra);
    const reroll = createElement('button', 'partyReroll', '引き直す');
    reroll.type = 'button';
    slot.append(link, reroll);
    return { slot, link, placeholder, image, name, subName, extra, reroll };
  }

  function showSilhouette(slot, url) {
    slot.slot.classList.add('isShuffling');
    slot.link.removeAttribute('href');
    slot.placeholder.hidden = true;
    slot.image.hidden = false;
    slot.image.src = url;
    slot.image.classList.add('isSilhouette');
    slot.name.textContent = '？？？';
    slot.subName.textContent = '';
    slot.extra.replaceChildren();
    slot.reroll.hidden = true;
  }

  function showEmptySlot(slot) {
    slot.slot.classList.add('isShuffling');
    slot.link.removeAttribute('href');
    slot.image.hidden = true;
    slot.placeholder.textContent = '？';
    slot.placeholder.hidden = false;
    slot.name.textContent = '？？？';
    slot.subName.textContent = '';
    slot.extra.replaceChildren();
    slot.reroll.hidden = true;
  }

  function showMember(slot, item, imageUrl, index) {
    slot.slot.classList.remove('isShuffling');
    slot.link.href = `#item/${encodeURIComponent(item.id)}`;
    const url = imageUrl === undefined ? item.images?.[0]?.url : imageUrl;
    slot.image.classList.remove('isSilhouette');
    if (url) {
      slot.image.src = url;
      slot.image.alt = item.name;
      slot.image.hidden = false;
      slot.placeholder.hidden = true;
    } else {
      slot.image.hidden = true;
      slot.placeholder.textContent = [...item.name][0] ?? '？';
      slot.placeholder.hidden = false;
    }
    slot.name.textContent = item.name;
    slot.subName.textContent = item.subName;
    slot.subName.hidden = !item.subName;
    slot.extra.replaceChildren(...fields.map((field) => renderFieldValue(field, item)));
    slot.reroll.hidden = false;
    slot.reroll.disabled = busy;
    slot.reroll.onclick = () => reroll(index);
  }

  let slots = [];

  function renderParty() {
    const members = party ? party.members.map((id) => itemsById.get(id)).filter(Boolean) : [];
    const game = party ? gamesById.get(party.gameId) : null;
    partyHeader.hidden = members.length === 0;
    partyTitle.textContent = game ? `${game.name}のパーティ` : '';
    partyMeta.textContent = party?.at ? `${timeFormat.format(new Date(party.at))} に選出` : '';
    slots = members.map(() => createSlot());
    list.replaceChildren(...slots.map((slot) => slot.slot));
    members.forEach((item, index) => showMember(slots[index], item, undefined, index));
    if (members.length === 0) {
      list.append(createElement('li', 'itemRowEmpty partyEmpty', 'ソフトとオプションを選んで、下のボタンを押してください'));
    }
    note.textContent = members.length && members.length < size ? `条件に合う候補が足りないため、${members.length}体だけ選びました` : '';
    note.hidden = !note.textContent;
    updateButton();
  }

  // 候補からシャッフル用の画像を先読みし、読み込めたものを frames に入れていく
  function startShuffle(candidates, targetSlots) {
    const frames = [];
    const sample = [...candidates];
    for (let i = 0; i < Math.min(preloadCount, sample.length); i += 1) {
      const j = i + Math.floor(Math.random() * (sample.length - i));
      [sample[i], sample[j]] = [sample[j], sample[i]];
      preloadImage(sample[i].images?.[0]?.url).then((url) => {
        if (url) frames.push(url);
      });
    }
    const tick = () => {
      for (const slot of targetSlots()) {
        if (frames.length) showSilhouette(slot, pickRandom(frames));
        else showEmptySlot(slot);
      }
    };
    tick();
    const timerId = setInterval(tick, tickIntervalMs);
    return () => clearInterval(timerId);
  }

  async function drawParty() {
    if (busy) return;
    if (party?.members.length && !window.confirm('今のパーティを選び直しますか？')) return;
    const options = { ...settings.options };
    const candidates = candidatesFor(settings.gameId, options);
    if (candidates.length === 0) return;
    setBusy(true);
    const members = pickParty({ candidates, options, species, starters: gamesById.get(settings.gameId).starters, size });
    const finalImages = members.map((item) => preloadImage(item.images?.[0]?.url, finalImageTimeoutMs));
    const game = gamesById.get(settings.gameId);

    partyHeader.hidden = false;
    partyTitle.textContent = `${game.name}のパーティ`;
    partyMeta.textContent = '選出中…';
    note.hidden = true;
    slots = members.map(() => createSlot());
    list.replaceChildren(...slots.map((slot) => slot.slot));
    const revealed = new Set();
    const stopShuffle = startShuffle(candidates, () => slots.filter((_, index) => !revealed.has(index)));
    window.scrollTo({ top: list.getBoundingClientRect().top + window.scrollY - 120, behavior: 'smooth' });

    await wait(firstRevealMs);
    for (const [index, item] of members.entries()) {
      const url = await finalImages[index];
      revealed.add(index);
      showMember(slots[index], item, url, index);
      if (index < members.length - 1) await wait(revealIntervalMs);
    }
    stopShuffle();

    party = { gameId: settings.gameId, options, members: members.map((item) => item.id), at: Date.now() };
    saveState();
    renderParty();
    setBusy(false);
  }

  async function reroll(index) {
    if (busy || !party) return;
    const game = gamesById.get(party.gameId);
    const candidates = game ? partyCandidates({ game, options: party.options, itemsById, species }) : [];
    const current = itemsById.get(party.members[index]);
    const others = party.members.filter((_, i) => i !== index).map((id) => itemsById.get(id)).filter(Boolean);
    const item = pickMember({ candidates, members: others, options: party.options, species, starters: game?.starters, avoid: current });
    if (!item) return;
    setBusy(true);
    const finalImage = preloadImage(item.images?.[0]?.url, finalImageTimeoutMs);
    const slot = slots[index];
    const stopShuffle = startShuffle(candidates, () => [slot]);
    await wait(rerollShuffleMs);
    const url = await finalImage;
    stopShuffle();
    showMember(slot, item, url, index);
    party = { ...party, members: party.members.map((id, i) => (i === index ? item.id : id)), at: Date.now() };
    partyMeta.textContent = `${timeFormat.format(new Date(party.at))} に選出`;
    saveState();
    setBusy(false);
  }

  button.addEventListener('click', drawParty);
  renderSettings();
  renderParty();

  return { list, isBusy: () => busy };
}
