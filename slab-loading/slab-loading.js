/* [掛載套件] SLAB loading screen
 * 階段：enter → loading → done → exit；載入完成時呼叫 SlabLoading.finish()
 * <script> 屬性：data-auto-finish="false" 關閉 window load 自動完成；data-loading-text / data-done-text 更換文字
 * 對外：SlabLoading.start()、SlabLoading.finish()（回傳 Promise，退場結束時 resolve）、document 事件 slab-loading-end */
(function () {
    var scriptData = document.currentScript ? document.currentScript.dataset : {};
    var isAutoFinish = scriptData.autoFinish !== "false";
    var loadingText = scriptData.loadingText || "LOADING";
    var doneText = scriptData.doneText || "COMPLETE";

    var screenTemplate =
        '<div class="slab-loading-logo" aria-label="SLAB">' +
            '<div class="slab-loading-reveal">' +
                '<div class="slab-loading-layer slab-loading-dim"></div>' +
                '<div class="slab-loading-layer slab-loading-sweep"><div class="slab-loading-sweep-beam"></div></div>' +
            '</div>' +
            '<div class="slab-loading-fill"><div class="slab-loading-layer slab-loading-complete"></div></div>' +
        '</div>' +
        '<div class="slab-loading-text">' +
            '<span class="slab-loading-text-state slab-loading-text-state-loading">' +
                '<span class="slab-loading-text-label"></span>' +
                '<span class="slab-loading-text-dots"><span>.</span><span>.</span><span>.</span></span>' +
            '</span>' +
            '<span class="slab-loading-text-state slab-loading-text-state-done"></span>' +
        '</div>';

    var screen = null;
    var currentPhase = "idle";
    var isFinishPending = false;
    var phaseTimers = [];
    var endResolvers = [];
    var enterMs = 0, doneMs = 0, exitMs = 0;

    function setPhase(phase) {
        currentPhase = phase;
        screen.dataset.phase = phase;
    }

    function clearPhaseTimers() {
        phaseTimers.forEach(clearTimeout);
        phaseTimers = [];
    }

    function resolveEndPromises() {
        endResolvers.forEach(function (resolve) { resolve(); });
        endResolvers = [];
    }

    function runFinish() {
        isFinishPending = false;
        setPhase("done");
        phaseTimers.push(setTimeout(function () {
            setPhase("exit");
            phaseTimers.push(setTimeout(function () {
                screen.hidden = true;
                document.documentElement.classList.remove("slab-loading-lock");
                currentPhase = "ended";
                resolveEndPromises();
                document.dispatchEvent(new CustomEvent("slab-loading-end"));
            }, exitMs));
        }, doneMs));
    }

    function isReducedMotion() {
        return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function endImmediately() {
        screen.hidden = true;
        document.documentElement.classList.remove("slab-loading-lock");
        currentPhase = "ended";
        resolveEndPromises();
        document.dispatchEvent(new CustomEvent("slab-loading-end"));
    }

    function begin() {
        clearPhaseTimers();
        // 減少動態：不顯示遮罩、不鎖捲動，直接視為結束
        if (isReducedMotion()) {
            endImmediately();
            return;
        }
        screen.hidden = false;
        document.documentElement.classList.add("slab-loading-lock");
        setPhase("enter");
        phaseTimers.push(setTimeout(function () {
            setPhase("loading");
            if (isFinishPending) runFinish();
        }, enterMs));
    }

    function start() {
        if (!screen) return;
        isFinishPending = false;
        begin();
    }

    function finish() {
        var endPromise = new Promise(function (resolve) { endResolvers.push(resolve); });
        if (currentPhase === "idle" || currentPhase === "enter") isFinishPending = true;
        else if (currentPhase === "loading") runFinish();
        else if (currentPhase === "ended") resolveEndPromises();
        return endPromise;
    }

    function mount() {
        screen = document.createElement("div");
        screen.className = "slab-loading";
        screen.setAttribute("role", "status");
        screen.setAttribute("aria-live", "polite");
        screen.innerHTML = screenTemplate;
        screen.querySelector(".slab-loading-text-label").textContent = loadingText;
        screen.querySelector(".slab-loading-text-state-done").textContent = doneText;
        document.body.insertBefore(screen, document.body.firstChild);

        var screenStyles = getComputedStyle(screen);
        function readMs(name) { return parseFloat(screenStyles.getPropertyValue(name)); }
        enterMs = readMs("--slab-loading-enter-ms");
        doneMs = readMs("--slab-loading-done-ms");
        exitMs = readMs("--slab-loading-exit-ms");
    }

    function init() {
        mount();
        begin();
        if (!isAutoFinish) return;
        if (document.readyState === "complete") finish();
        else window.addEventListener("load", finish);
    }

    window.SlabLoading = { start: start, finish: finish };

    if (document.body) init();
    else document.addEventListener("DOMContentLoaded", init);
})();
