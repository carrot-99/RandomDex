// 起動、作品の読み込み、画面の切り替え
// 画面は URL の # で切り替える（スマホの戻る操作で前の画面に戻れる）
//   （なし）        抽選画面：待機中・抽選中・結果表示
//   #list           一覧画面
//   #history        抽選履歴画面
//   #party          パーティ画面（workConfig.json に party がある作品だけ）
//   #item/<id>      詳細画面（一覧・履歴から開く）
import { createRoulette } from './roulette.js';
import { renderDetail } from './detailView.js';
import { createImageSwitcher } from './imageSwitcher.js';
import { createFilterPanel, filterItems, loadSelections, saveSelections, countActiveSelections } from './filter.js';
import { createListView } from './listView.js';
import { loadHistory, addHistory, clearHistory } from './history.js';
import { createHistoryView } from './historyView.js';
import { createPartyView } from './partyView.js';

const byId = (id) => document.getElementById(id);

const elements = {
  targetCount: byId('targetCount'),
  workSelect: byId('workSelect'),
  viewSwitchButton: byId('viewSwitchButton'),
  filterButton: byId('filterButton'),
  filterBadge: byId('filterBadge'),
  filterSheet: byId('filterSheet'),
  // 抽選画面
  drawView: byId('drawView'),
  imageFrame: byId('imageFrame'),
  placeholder: byId('placeholder'),
  resultImage: byId('resultImage'),
  frameText: byId('frameText'),
  imageLabel: byId('imageLabel'),
  imageDots: byId('imageDots'),
  detailArea: byId('detailArea'),
  itemName: byId('itemName'),
  itemSubName: byId('itemSubName'),
  detailList: byId('detailList'),
  errorMessage: byId('errorMessage'),
  actionBar: byId('actionBar'),
  mainButton: byId('mainButton'),
  // 一覧画面
  listView: byId('listView'),
  searchInput: byId('searchInput'),
  listCount: byId('listCount'),
  itemList: byId('itemList'),
  // 抽選履歴画面
  historyView: byId('historyView'),
  historyList: byId('historyList'),
  historyCount: byId('historyCount'),
  historyClearButton: byId('historyClearButton'),
  backLink: byId('backLink'),
  // 詳細画面
  itemView: byId('itemView'),
  itemImageFrame: byId('itemImageFrame'),
  itemPlaceholder: byId('itemPlaceholder'),
  itemImage: byId('itemImage'),
  itemImageLabel: byId('itemImageLabel'),
  itemImageDots: byId('itemImageDots'),
  itemViewName: byId('itemViewName'),
  itemViewSubName: byId('itemViewSubName'),
  itemViewDetailList: byId('itemViewDetailList'),
  // パーティ画面
  partyView: byId('partyView'),
  partyContent: byId('partyContent'),
  partyActionBar: byId('partyActionBar'),
  partyButton: byId('partyButton'),
  modeTabs: [...document.querySelectorAll('.modeTabs')],
};

// 決定後、シルエットのまま止めてからカラーにするまでの時間
const revealDelayMs = 450;

const state = {
  view: 'draw', // draw | party | list | history | item
  phase: 'idle', // idle | drawing | stopping | result
  workConfig: null,
  items: [],
  itemsById: new Map(),
  targetItems: [],
  // 一覧・履歴のスクロール位置（詳細から戻ったときに使う）
  scrollByView: {},
  // 詳細の「戻る」の行き先
  lastListView: 'list',
  currentItem: null,
  // パーティの選出中
  partyBusy: false,
};

let listView = null;
let historyView = null;
let partyView = null;

// index.html の data-version を付けて、データも公開ファイルと同じ版を読む
const assetVersion = document.documentElement.dataset.version ?? '';

async function loadJson(url) {
  const response = await fetch(assetVersion ? `${url}?v=${assetVersion}` : url);
  if (!response.ok) throw new Error(`${url} の読み込みに失敗しました（${response.status}）`);
  return response.json();
}

// 選んでいる作品（作品が複数あるとき）。キーは必ず RandomDex_ で始める
const currentWorkKey = 'RandomDex_currentWork';

function loadCurrentWorkId() {
  try {
    return localStorage.getItem(currentWorkKey);
  } catch {
    return null;
  }
}

function saveCurrentWorkId(workId) {
  try {
    localStorage.setItem(currentWorkKey, workId);
  } catch {
    // 保存できない環境では次回は先頭の作品になる
  }
}

// 作品が2つ以上あればヘッダーに切り替えを出す。切り替えたら作品を保存して読み込み直す
function setUpWorkSelect(workList, currentWorkId) {
  if (workList.length < 2) return;
  for (const work of workList) {
    const option = document.createElement('option');
    option.value = work.workId;
    option.textContent = work.title;
    option.selected = work.workId === currentWorkId;
    elements.workSelect.append(option);
  }
  elements.workSelect.hidden = false;
  elements.workSelect.addEventListener('change', () => {
    saveCurrentWorkId(elements.workSelect.value);
    // 画面・絞り込み・履歴を作品ごとに作り直すため、抽選画面から読み込み直す
    location.replace(location.pathname + location.search);
  });
}

async function loadWork() {
  const workList = [...await loadJson('./works/workList.json')].sort((a, b) => a.order - b.order);
  const savedWorkId = loadCurrentWorkId();
  const work = workList.find((entry) => entry.workId === savedWorkId) ?? workList[0];
  setUpWorkSelect(workList, work.workId);
  const [workConfig, items] = await Promise.all([
    loadJson(`./works/${work.workId}/workConfig.json`),
    loadJson(`./works/${work.workId}/items.json`),
  ]);
  return { workConfig, items };
}

// ---------------------------------------------------------------------------
// 抽選画面
// ---------------------------------------------------------------------------

// 画像の無い作品では、placeholder に名前の1文字目を出す
function initialOf(item) {
  return [...(item?.name ?? '')][0] ?? '？';
}

function showImage(url, { silhouette }) {
  elements.resultImage.src = url;
  elements.resultImage.classList.toggle('isSilhouette', silhouette);
  elements.resultImage.hidden = false;
  elements.placeholder.hidden = true;
  elements.frameText.hidden = true;
}

function showPlaceholder(text = '？') {
  elements.resultImage.hidden = true;
  elements.resultImage.removeAttribute('src');
  elements.frameText.hidden = true;
  elements.placeholder.textContent = text;
  elements.placeholder.hidden = false;
}

// 画像の無い item の抽選中は名前を入れ替えて表示する
function showFrameText(text) {
  elements.resultImage.hidden = true;
  elements.placeholder.hidden = true;
  elements.frameText.textContent = text;
  elements.frameText.hidden = false;
}

const roulette = createRoulette({
  onFrame({ item, url }) {
    if (url) showImage(url, { silhouette: true });
    else showFrameText(item.name);
  },
});

const imageSwitcher = createImageSwitcher({
  frame: elements.imageFrame,
  image: elements.resultImage,
  label: elements.imageLabel,
  dots: elements.imageDots,
});

function setPhase(phase) {
  state.phase = phase;
  elements.drawView.dataset.state = phase;
  elements.mainButton.dataset.phase = phase;
  elements.mainButton.textContent = phase === 'drawing' || phase === 'stopping' ? 'STOP' : 'START';
  elements.mainButton.disabled = state.targetItems.length === 0 || phase === 'stopping';
  updateBusy();
}

function isBusy() {
  return state.phase === 'drawing' || state.phase === 'stopping' || state.partyBusy;
}

// 抽選中は対象が変わらないよう、絞り込みと画面切り替えをできなくする
function updateBusy() {
  const busy = isBusy();
  elements.filterButton.disabled = !state.workConfig || busy;
  elements.workSelect.disabled = busy;
  for (const link of [elements.viewSwitchButton, ...elements.modeTabs.flatMap((tabs) => [...tabs.children])]) {
    link.classList.toggle('isDisabled', busy);
    link.setAttribute('aria-disabled', String(busy));
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startDrawing() {
  imageSwitcher.hide();
  elements.detailArea.hidden = true;
  showPlaceholder();
  window.scrollTo({ top: 0 });
  roulette.start(state.targetItems);
  setPhase('drawing');
}

async function stopDrawing() {
  setPhase('stopping');
  const result = await roulette.stop();
  if (!result) {
    showPlaceholder();
    setPhase('idle');
    return;
  }
  await wait(revealDelayMs);
  showResult(result.item, result.imageUrl);
}

function fillDetail({ name, subName, list }, item) {
  name.textContent = item.name;
  subName.textContent = item.subName;
  subName.hidden = !item.subName;
  renderDetail(list, item, state.workConfig);
}

function showResult(item, imageUrl) {
  if (imageUrl) {
    showImage(imageUrl, { silhouette: false });
    imageSwitcher.show(item.images);
  } else {
    showPlaceholder(item.images?.length ? '？' : initialOf(item));
  }
  fillDetail({ name: elements.itemName, subName: elements.itemSubName, list: elements.detailList }, item);
  elements.detailArea.hidden = false;
  historyView?.setEntries(addHistory(state.workConfig.workId, item.id));
  setPhase('result');
}

elements.mainButton.addEventListener('click', () => {
  if (state.phase === 'drawing') stopDrawing();
  else if (state.phase === 'idle' || state.phase === 'result') startDrawing();
});

// ---------------------------------------------------------------------------
// 詳細画面（一覧・履歴から開く）
// ---------------------------------------------------------------------------

const itemImageSwitcher = createImageSwitcher({
  frame: elements.itemImageFrame,
  image: elements.itemImage,
  label: elements.itemImageLabel,
  dots: elements.itemImageDots,
});

function showItemView(item) {
  elements.itemPlaceholder.textContent = item.images?.length ? '？' : initialOf(item);
  if (item.images?.length) {
    elements.itemImage.hidden = false;
    elements.itemPlaceholder.hidden = true;
    itemImageSwitcher.show(item.images);
  } else {
    itemImageSwitcher.hide();
    elements.itemImage.hidden = true;
    elements.itemPlaceholder.hidden = false;
  }
  elements.itemImage.alt = item.name;
  fillDetail({ name: elements.itemViewName, subName: elements.itemViewSubName, list: elements.itemViewDetailList }, item);
}

// 画像の読み込みに失敗したら「？」に戻す
elements.itemImage.addEventListener('error', () => {
  elements.itemImage.hidden = true;
  elements.itemPlaceholder.hidden = false;
});
elements.itemImage.addEventListener('load', () => {
  elements.itemImage.hidden = false;
  elements.itemPlaceholder.hidden = true;
});

// ---------------------------------------------------------------------------
// 画面の切り替え
// ---------------------------------------------------------------------------

function parseHash() {
  const hash = decodeURIComponent(location.hash.replace(/^#/, ''));
  if (hash === 'list') return { view: 'list' };
  if (hash === 'history') return { view: 'history' };
  if (hash === 'party') return { view: partyView ? 'party' : 'draw' };
  if (hash.startsWith('item/')) return { view: 'item', id: hash.slice('item/'.length) };
  return { view: 'draw' };
}

function route() {
  if (!state.workConfig) return;
  // 抽選中に戻る操作などで画面が変わらないようにする
  if (isBusy()) {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    return;
  }
  const previousView = state.view;
  let { view, id } = parseHash();
  const item = view === 'item' ? state.itemsById.get(id) : null;
  if (view === 'item' && !item) view = 'list';
  // hashchange と popstate の両方で呼ばれても同じ画面なら何もしない
  if (view === previousView && (view !== 'item' || item === state.currentItem)) return;
  state.currentItem = item;

  // 詳細を開ける画面（戻ったときにスクロール位置を戻す）
  const isListLike = (name) => name === 'list' || name === 'history' || name === 'party';
  if (isListLike(previousView)) state.scrollByView[previousView] = window.scrollY;
  if (isListLike(view)) state.lastListView = view;

  state.view = view;
  document.body.dataset.view = view;
  elements.drawView.hidden = view !== 'draw';
  elements.listView.hidden = view !== 'list';
  elements.historyView.hidden = view !== 'history';
  elements.itemView.hidden = view !== 'item';
  elements.partyView.hidden = view !== 'party';
  elements.actionBar.hidden = view !== 'draw';
  elements.partyActionBar.hidden = view !== 'party';
  // パーティは絞り込みを使わない（候補はソフトとオプションで決まる）
  elements.filterButton.hidden = view === 'party';
  elements.targetCount.hidden = view === 'party';
  const isDrawLike = view === 'draw' || view === 'party';
  elements.viewSwitchButton.textContent = isDrawLike ? '一覧' : '抽選';
  elements.viewSwitchButton.href = isDrawLike ? '#list' : '#';
  elements.backLink.href = `#${state.lastListView}`;

  if (view === 'item') {
    showItemView(item);
    window.scrollTo({ top: 0 });
  } else if (isListLike(view)) {
    // 詳細から戻ったときは元のスクロール位置に戻す
    window.scrollTo({ top: previousView === 'item' ? state.scrollByView[view] ?? 0 : 0 });
  } else {
    window.scrollTo({ top: 0 });
  }
}

elements.viewSwitchButton.addEventListener('click', (event) => {
  if (elements.viewSwitchButton.classList.contains('isDisabled')) {
    event.preventDefault();
    return;
  }
  // 抽選画面へ戻るときは # を消す
  if (state.view !== 'draw' && state.view !== 'party') {
    event.preventDefault();
    history.pushState(null, '', location.pathname + location.search);
    route();
  }
});

// 1体／パーティの切り替え。抽選画面（#）へは # を消して移る
for (const tabs of elements.modeTabs) {
  tabs.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (!link) return;
    event.preventDefault();
    if (link.classList.contains('isDisabled')) return;
    const hash = link.getAttribute('href');
    if (hash === '#' ? location.hash === '' : location.hash === hash) return;
    history.pushState(null, '', hash === '#' ? location.pathname + location.search : hash);
    route();
  });
}

// 詳細の「戻る」：一覧・履歴から開いたときはブラウザの戻るを使い、スクロール位置を保つ
elements.backLink.addEventListener('click', (event) => {
  if (history.state?.fromList) {
    event.preventDefault();
    history.back();
  }
});

function handleItemLinkClicks(list) {
  list.addEventListener('click', (event) => {
    const link = event.target.closest('a.itemLink');
    if (!link) return;
    event.preventDefault();
    // 選出中など、リンク先がまだ無い枠は開かない
    if (!link.hasAttribute('href')) return;
    history.pushState({ fromList: true }, '', link.getAttribute('href'));
    route();
  });
}
handleItemLinkClicks(elements.itemList);
handleItemLinkClicks(elements.historyList);

// スクロール位置は自分で戻すので、ブラウザの自動復元は切る
history.scrollRestoration = 'manual';
window.addEventListener('hashchange', route);
window.addEventListener('popstate', route);

// ---------------------------------------------------------------------------
// 絞り込み
// ---------------------------------------------------------------------------

function applySelections(selections) {
  const filters = state.workConfig.filters ?? [];
  state.targetItems = filterItems(state.items, filters, selections);
  elements.targetCount.textContent = `対象 ${state.targetItems.length}件`;
  const activeCount = countActiveSelections(filters, selections);
  elements.filterBadge.textContent = activeCount;
  elements.filterBadge.hidden = activeCount === 0;
  elements.filterButton.classList.toggle('isActive', activeCount > 0);
  listView?.setItems(state.targetItems);
}

// ---------------------------------------------------------------------------
// 起動
// ---------------------------------------------------------------------------

async function init() {
  try {
    const { workConfig, items } = await loadWork();
    state.workConfig = workConfig;
    state.items = items;
    state.itemsById = new Map(items.map((item) => [item.id, item]));
    listView = createListView({
      list: elements.itemList,
      count: elements.listCount,
      searchInput: elements.searchInput,
      workConfig,
    });

    historyView = createHistoryView({
      list: elements.historyList,
      count: elements.historyCount,
      clearButton: elements.historyClearButton,
      workConfig,
      itemsById: state.itemsById,
      onClear() {
        historyView.setEntries(clearHistory(workConfig.workId));
      },
    });
    historyView.setEntries(loadHistory(workConfig.workId));

    if (workConfig.party) {
      const partyData = await loadJson(`./works/${workConfig.workId}/${workConfig.party.dataFile}`);
      partyView = createPartyView({
        root: elements.partyContent,
        button: elements.partyButton,
        workConfig,
        itemsById: state.itemsById,
        partyData,
        onBusyChange(busy) {
          state.partyBusy = busy;
          updateBusy();
        },
      });
      handleItemLinkClicks(partyView.list);
      for (const tabs of elements.modeTabs) tabs.hidden = false;
    }

    const filters = workConfig.filters ?? [];
    const selections = loadSelections(workConfig.workId, filters, items);
    applySelections(selections);

    const filterPanel = createFilterPanel({
      root: elements.filterSheet,
      workConfig,
      items,
      initialSelections: selections,
      onApply(newSelections) {
        saveSelections(workConfig.workId, newSelections);
        applySelections(newSelections);
        setPhase(state.phase);
      },
    });
    elements.filterButton.addEventListener('click', () => filterPanel.open());
    setPhase('idle');
    route();
  } catch (error) {
    elements.targetCount.textContent = '';
    elements.errorMessage.textContent = `${error.message}（再読み込みすると直ることがあります）`;
    elements.errorMessage.hidden = false;
  }
}

init();
