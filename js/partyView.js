// ランダムパーティ画面
// - ソフトとオプションを選び、「パーティを選ぶ」で6体をシルエットから1体ずつ順に決める
// - 各枠の「引き直す」でその1体だけ選び直せる（残りの5体と同じ条件で選ぶ）
// - タイプの表示はそのソフトの世代のタイプ（詳細画面は今のタイプ）
// - 最後に選んだパーティと設定はブラウザに保存し、次に開いたときもそのまま表示する
// - 枠をタップすると詳細画面を開く（app.js が itemLink のクリックを受け取る）

import { preloadImage, pickRandom } from './roulette.js';
import { renderFieldValue } from './detailView.js';
import { resolveListFields } from './listView.js';
import {
  partyCandidates, partyRequirements, unmetRequirements, itemForGame, pickParty, pickReplacement,
  loadPartyState, savePartyState,
} from './party.js';

const tickIntervalMs = 90;
const preloadCount = 24;
// シャッフルを始めてから1体目を出すまで、と1体ずつ出す間隔
const firstRevealMs = 700;
const revealIntervalMs = 320;
const rerollShuffleMs = 600;
const finalImageTimeoutMs = 4000;

// ON/OFF のオプション
const optionDefinitions = [
  { key: 'family', label: '進化系統で1枠' },
  { key: 'finalOnly', label: '最終進化のみ' },
  { key: 'includeExtra', label: '追加コンテンツ', extraOnly: true },
];

// 3択などの切り替え
const ruleDefinitions = [
  {
    key: 'starterRule', label: '御三家', startersOnly: true,
    choices: [['any', '制限なし'], ['max1', '1体まで'], ['exactly1', '必ず1体']],
  },
  {
    key: 'legendRule', label: '伝説・幻',
    choices: [['exclude', '含めない'], ['max1', '1体まで'], ['any', '制限なし']],
  },
];

const typeRuleChoices = [['only', 'このタイプのみ'], ['required', '1体以上入れる']];
const typeRuleHints = {
  only: '選んだタイプのどれかを持つポケモンだけから選びます',
  required: '選んだタイプごとに、少なくとも1体はそのタイプを入れます',
};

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
  // 条件は折りたためる（パーティを選んだあとは、旅の途中で見返すときにパーティが先に見えるよう閉じておく）
  const settingsArea = createElement('details', 'partySettings');
  settingsArea.open = !(saved.party?.members.length);
  const settingsSummary = createElement('summary', 'partySettingsSummary');
  const summaryTitle = createElement('span', 'partySummaryTitle', '条件');
  const summaryText = createElement('span', 'partySummaryText');
  settingsSummary.append(summaryTitle, summaryText);
  settingsArea.append(settingsSummary);
  const gameLabel = createElement('label', 'partyField');
  gameLabel.append(createElement('span', 'filterLabel', 'ソフト'));
  const gameSelect = createElement('select', 'partyGameSelect');
  for (const game of games) {
    const option = createElement('option', '', game.name);
    option.value = game.id;
    gameSelect.append(option);
  }
  gameLabel.append(gameSelect);
  settingsArea.append(gameLabel);

  // 設定を変えたら保存して表示し直す
  function setOption(key, value) {
    settings.options = { ...settings.options, [key]: value };
    saveState();
    renderSettings();
  }

  const controls = []; // 選出中に止める部品

  const optionSection = createElement('section', 'partySection');
  const optionList = createElement('div', 'filterOptions');
  const optionButtons = [];
  for (const definition of optionDefinitions) {
    const optionButton = createElement('button', 'filterChip', definition.label);
    optionButton.type = 'button';
    optionButton.addEventListener('click', () => setOption(definition.key, !settings.options[definition.key]));
    optionButtons.push({ definition, button: optionButton });
    controls.push(optionButton);
    optionList.append(optionButton);
  }
  optionSection.append(createElement('h3', 'filterLabel', 'オプション'), optionList);
  settingsArea.append(optionSection);

  // 切り替え（いずれか1つを選ぶボタンの組）
  function createToggle(label, choices, onSelect) {
    const toggle = createElement('div', 'matchToggle');
    toggle.setAttribute('role', 'group');
    toggle.setAttribute('aria-label', label);
    const buttons = choices.map(([value, text]) => {
      const choiceButton = createElement('button', 'matchToggleButton', text);
      choiceButton.type = 'button';
      choiceButton.addEventListener('click', () => onSelect(value));
      controls.push(choiceButton);
      toggle.append(choiceButton);
      return { value, button: choiceButton };
    });
    const render = (current) => {
      for (const { value, button: choiceButton } of buttons) {
        choiceButton.classList.toggle('isSelected', value === current);
        choiceButton.setAttribute('aria-pressed', String(value === current));
      }
    };
    return { toggle, render };
  }

  const ruleRows = [];
  for (const definition of ruleDefinitions) {
    const row = createElement('div', 'partyRuleRow');
    const { toggle, render } = createToggle(definition.label, definition.choices, (value) => setOption(definition.key, value));
    row.append(createElement('h3', 'filterLabel', definition.label), toggle);
    ruleRows.push({ definition, row, render });
    settingsArea.append(row);
  }

  // タイプ
  const typeField = (workConfig.displayFields ?? []).find((field) => field.key === (workConfig.party?.typeKey ?? 'types'));
  const typeColors = typeField?.colors ?? {};
  const typeSection = createElement('section', 'partySection');
  const typeHeader = createElement('div', 'filterSectionHeader');
  const typeToggle = createToggle('タイプの指定方法', typeRuleChoices, (value) => setOption('typeRule', value));
  typeHeader.append(createElement('h3', 'filterLabel', 'タイプ'), typeToggle.toggle);
  const typeHint = createElement('p', 'partyHint');
  const typeList = createElement('div', 'filterOptions');
  const typeButtons = Object.keys(typeColors).map((type) => {
    const typeButton = createElement('button', 'filterChip partyTypeChip', type);
    typeButton.type = 'button';
    typeButton.style.setProperty('--chipColor', typeColors[type]);
    typeButton.addEventListener('click', () => {
      const types = new Set(settings.options.types);
      if (types.has(type)) types.delete(type);
      else types.add(type);
      // 選んだ順ではなく、タイプの並び順で持つ
      setOption('types', Object.keys(typeColors).filter((value) => types.has(value)));
    });
    controls.push(typeButton);
    typeList.append(typeButton);
    return { type, button: typeButton };
  });
  const typeClearButton = createElement('button', 'textButton partyTypeClear', 'タイプの指定をクリア');
  typeClearButton.type = 'button';
  typeClearButton.addEventListener('click', () => setOption('types', []));
  controls.push(typeClearButton);
  typeSection.append(typeHeader, typeHint, typeList, typeClearButton);
  if (typeButtons.length) settingsArea.append(typeSection);

  const candidateCount = createElement('p', 'partyCandidateCount');
  settingsArea.append(candidateCount);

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

  // パーティのメンバー（そのソフトの世代のタイプにした item）
  function membersOf(currentParty) {
    const game = currentParty ? gamesById.get(currentParty.gameId) : null;
    if (!game) return [];
    return currentParty.members.map((id) => itemsById.get(id)).filter(Boolean).map((item) => itemForGame(item, game, species));
  }

  function renderSettings() {
    const game = gamesById.get(settings.gameId);
    gameSelect.value = settings.gameId;
    const { options } = settings;
    for (const { definition, button: optionButton } of optionButtons) {
      optionButton.hidden = definition.extraOnly && !game.extra;
      if (definition.extraOnly && game.extra) optionButton.textContent = `${definition.label}（${game.extra.label}）`;
      const selected = Boolean(options[definition.key]);
      optionButton.classList.toggle('isSelected', selected);
      optionButton.setAttribute('aria-pressed', String(selected));
    }
    for (const { definition, row, render } of ruleRows) {
      row.hidden = definition.startersOnly && !game.starters;
      render(options[definition.key]);
    }
    typeToggle.render(options.typeRule);
    typeHint.textContent = typeRuleHints[options.typeRule];
    for (const { type, button: typeButton } of typeButtons) {
      const selected = options.types.includes(type);
      typeButton.classList.toggle('isSelected', selected);
      typeButton.setAttribute('aria-pressed', String(selected));
    }
    typeClearButton.hidden = options.types.length === 0;

    const candidates = candidatesFor(settings.gameId, options);
    const extraText = options.includeExtra && game.extra ? `＋${game.extra.label}` : '';
    let countText = `候補 ${candidates.length}匹（${game.dexLabel}${extraText}）`;
    // 候補の中に1体もいない「必ず入れる」条件は、先に知らせる
    const impossible = partyRequirements({ game, options, species })
      .filter((requirement) => !candidates.some((item) => requirement.test(item)));
    if (impossible.length) countText += `。${impossible.map((requirement) => requirement.label).join('・')}は候補にいません`;
    if (options.typeRule === 'required' && options.types.length > size) countText += `。タイプは${size}つまでしか満たせません`;
    candidateCount.textContent = countText;
    summaryText.textContent = `${game.name}・候補${candidates.length}匹`;
    candidateCount.classList.toggle('isZero', candidates.length === 0 || impossible.length > 0);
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
    for (const control of controls) control.disabled = value;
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

  function renderNote(members) {
    const game = party ? gamesById.get(party.gameId) : null;
    const messages = [];
    if (members.length && members.length < size) messages.push(`条件に合う候補が足りないため、${members.length}体だけ選びました`);
    if (game && members.length) {
      const unmet = unmetRequirements(partyRequirements({ game, options: party.options, species }), members);
      if (unmet.length) messages.push(`満たせなかった条件：${unmet.map((requirement) => requirement.label).join('、')}`);
    }
    note.textContent = messages.join('。');
    note.hidden = messages.length === 0;
  }

  function renderParty() {
    const members = membersOf(party);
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
    renderNote(members);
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
    const game = gamesById.get(settings.gameId);
    const { members } = pickParty({ candidates, options, game, species, size });
    const finalImages = members.map((item) => preloadImage(item.images?.[0]?.url, finalImageTimeoutMs));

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
    const members = membersOf(party);
    const current = members[index];
    const others = members.filter((_, i) => i !== index);
    const item = game ? pickReplacement({ candidates, others, current, options: party.options, game, species }) : null;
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
    renderNote(membersOf(party));
    saveState();
    setBusy(false);
  }

  button.addEventListener('click', drawParty);
  renderSettings();
  renderParty();

  return { list, isBusy: () => busy };
}
