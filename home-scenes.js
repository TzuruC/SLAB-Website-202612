// 首頁開場的場景切換：每滾一格（滾輪、方向鍵、觸控滑動）換一個場景，用動畫播放
// 場景 0 海面與標題 → 1 白色格線背景與船隊戰情室 → 2 ASCII 與警報數據分析
// 場景 0、1 時鎖住頁面捲動；到場景 2 才放開，頁面照常往下捲

const lastScene = 2;
const transitionMs = 1200;   // 與 ship-stage.js 的轉場動畫時間相同

/**
 * 啟動首頁的場景切換
 * @param {{shipStage: object, siteHeader: HTMLElement, cargoIntro: HTMLElement|null, reducedMotion: MediaQueryList}} options 舞台、導覽列、舞台被蓋住的判斷區塊、減少動態設定
 */
export function setupHomeScenes({ shipStage, siteHeader, cargoIntro, reducedMotion }) {
  const root = document.documentElement;
  const frame = document.querySelector('.SLABVoyage_Frame');
  const title = frame.querySelector('.SLABTitle');
  const operations = frame.querySelector('.SLABVoyage_Operations');
  const alerts = frame.querySelector('.SLABVoyage_Alerts');
  let scene = 0;
  let tickLockedUntil = 0;
  let unlockTimer;
  let touchStartY;

  // 白色的「從甲板到貨艙」區塊蓋滿視窗之後，後面的舞台看不到了，暫停繪製
  function updatePause() {
    shipStage.setPaused(cargoIntro ? cargoIntro.getBoundingClientRect().top <= 0 : false);
  }

  // 場景 0、1 的畫面是白底或海面，導覽列要有底色；場景 2 與捲離頁頂後也是
  function updateHeader() {
    siteHeader.classList.toggle('SLABIsSolid', scene > 0 || window.scrollY > 24);
  }

  // 場景 0、1 鎖住捲動；到最後一個場景後，等動畫跑完才放開，避免慣性捲動一下子把頁面帶走
  function updateScrollLock(animated) {
    clearTimeout(unlockTimer);
    if (scene < lastScene) {
      root.classList.add('SLABIsSceneLocked');
      return;
    }
    if (animated) unlockTimer = setTimeout(() => root.classList.remove('SLABIsSceneLocked'), transitionMs);
    else root.classList.remove('SLABIsSceneLocked');
  }

  /**
   * 切到指定場景
   * @param {number} next 0 到 2
   * @param {boolean} animated true = 用動畫播放；false = 直接跳過去
   */
  function applyScene(next, animated) {
    scene = next;
    document.body.dataset.scene = String(next);
    title.inert = next > 0;
    operations.inert = next !== 1;
    alerts.inert = next !== lastScene;
    if (animated) shipStage.goTo(next);
    else shipStage.setProgress(next);
    updateScrollLock(animated);
    updateHeader();
  }

  /**
   * 往前或往回一格；回傳 false 代表這個方向不歸場景切換管（交給頁面自己捲）
   * @param {number} direction 1 往下、-1 往上
   */
  function stepScene(direction) {
    if (direction > 0 && scene < lastScene) applyScene(scene + 1, true);
    else if (direction < 0 && scene > 0 && window.scrollY <= 1) applyScene(scene - 1, true);
  }

  // 一次滾動（滾輪、慣性捲動、按住按鍵）只算一個 tick：走完一步後要先安靜一小段時間，下一次才算新的 tick
  function acceptTick(direction) {
    const now = performance.now();
    // 往上滾時頁面還在捲（還沒回到頁頂）：這是頁面自己在捲，不換場景；同時把鎖延長，等滾輪或慣性停下來再算新的一格，
    // 否則頁面剛捲到頂的那一刻，慣性的尾巴會立刻把場景倒退一格
    if (direction < 0 && window.scrollY > 1) {
      tickLockedUntil = Math.max(tickLockedUntil, now + 300);
      return;
    }
    const locked = now < tickLockedUntil;
    // 接受一個 tick 後，鎖到轉場動畫播完；鎖定期間每次滾動再延長 300 毫秒，慣性捲動或連續滾輪停下來之後才算新的 tick
    tickLockedUntil = Math.max(tickLockedUntil, now + (locked ? 300 : transitionMs));
    if (locked) return;
    stepScene(direction);
  }

  if (reducedMotion.matches) {
    // 減少動態：不播轉場也不鎖捲動，直接停在 ASCII 畫面，文字面板是一般的上下排列
    shipStage.setProgress(2);
    const onScroll = () => {
      siteHeader.classList.toggle('SLABIsSolid', window.scrollY > 24);
      updatePause();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return;
  }

  applyScene(location.hash === '#approach' ? 1 : 0, false);

  window.addEventListener('wheel', event => {
    if (event.ctrlKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    acceptTick(event.deltaY > 0 ? 1 : -1);
  }, { passive: true });
  window.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
    if (['ArrowDown', 'PageDown', ' '].includes(event.key) && scene < lastScene) {
      event.preventDefault();
      acceptTick(1);
    } else if (['ArrowUp', 'PageUp'].includes(event.key) && scene > 0 && window.scrollY <= 1) {
      event.preventDefault();
      acceptTick(-1);
    }
  });
  window.addEventListener('touchstart', event => {
    touchStartY = event.touches.length === 1 ? event.touches[0].clientY : undefined;
  }, { passive: true });
  window.addEventListener('touchend', event => {
    if (touchStartY === undefined || event.touches.length) return;
    const distance = touchStartY - event.changedTouches[0].clientY;
    touchStartY = undefined;
    if (Math.abs(distance) >= 30) acceptTick(distance > 0 ? 1 : -1);
  }, { passive: true });
  window.addEventListener('touchcancel', () => { touchStartY = undefined; });

  // 頁面被帶到開場區以下（錨點連結、重新整理後還原的捲動位置）：直接跳到最後一個場景，不重播動畫
  window.addEventListener('scroll', () => {
    if (scene < lastScene && window.scrollY > 1) applyScene(lastScene, false);
    updateHeader();
    updatePause();
  }, { passive: true });

  // 「認識我們的工作」與導覽列「工程方法」：回到頁頂並切到場景 1（船隊戰情室）
  document.querySelectorAll('a[href="#approach"]').forEach(link => {
    link.addEventListener('click', event => {
      event.preventDefault();
      window.scrollTo(0, 0);
      if (scene !== 1) applyScene(1, true);
    });
  });

  updatePause();
}
