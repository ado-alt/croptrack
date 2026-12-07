const REFRESH_THRESHOLD = 72;
const MAX_PULL_DISTANCE = 92;

export function attachPullToRefresh({ onRefresh, onError }) {
  const indicator = document.createElement("div");
  const spinner = document.createElement("span");
  const label = document.createElement("span");

  indicator.className = "pull-to-refresh-loader";
  indicator.setAttribute("role", "status");
  indicator.setAttribute("aria-live", "polite");
  indicator.setAttribute("aria-hidden", "true");

  spinner.className = "pull-to-refresh-spinner";
  spinner.setAttribute("aria-hidden", "true");
  label.className = "pull-to-refresh-label";
  label.textContent = "Pull down to refresh";

  indicator.append(spinner, label);
  document.body.prepend(indicator);

  let startY = 0;
  let distance = 0;
  let touchIdentifier = null;
  let pulling = false;
  let refreshing = false;

  function reset() {
    pulling = false;
    distance = 0;
    touchIdentifier = null;
    indicator.classList.remove(
      "is-visible",
      "is-ready",
      "is-refreshing"
    );
    indicator.style.setProperty("--pull-distance", "0px");
    indicator.setAttribute("aria-hidden", "true");
    label.textContent = "Pull down to refresh";
  }

  function getPageScrollTop() {
    return Math.max(
      window.scrollY || 0,
      document.documentElement.scrollTop || 0
    );
  }

  function onTouchStart(event) {
    if (
      refreshing ||
      event.touches.length !== 1 ||
      getPageScrollTop() > 0 ||
      !(event.target instanceof Element) ||
      event.target.closest(
        "input, textarea, select, button, a, [contenteditable='true'], #appSidebar"
      )
    ) {
      return;
    }

    const touch = event.touches[0];
    startY = touch.clientY;
    touchIdentifier = touch.identifier;
    distance = 0;
    pulling = true;
  }

  function onTouchMove(event) {
    if (!pulling || refreshing || event.touches.length !== 1) return;

    const touch = Array.from(event.touches).find(
      (item) => item.identifier === touchIdentifier
    );

    if (!touch || getPageScrollTop() > 0) {
      reset();
      return;
    }

    const delta = touch.clientY - startY;

    if (delta <= 0) {
      reset();
      return;
    }

    if (delta < 6) return;

    if (event.cancelable) {
      event.preventDefault();
    }

    distance = Math.min(delta * 0.75, MAX_PULL_DISTANCE);
    indicator.style.setProperty(
      "--pull-distance",
      `${distance}px`
    );
    indicator.classList.add("is-visible");
    indicator.setAttribute("aria-hidden", "false");

    const isReady = distance >= REFRESH_THRESHOLD;
    indicator.classList.toggle("is-ready", isReady);
    label.textContent = isReady
      ? "Release to refresh"
      : "Pull down to refresh";
  }

  async function runRefresh() {
    refreshing = true;
    indicator.classList.remove("is-ready");
    indicator.classList.add("is-refreshing");
    indicator.style.setProperty(
      "--pull-distance",
      `${REFRESH_THRESHOLD}px`
    );
    label.textContent = "Refreshing...";

    try {
      await onRefresh();
    } catch (error) {
      console.error("Pull-to-refresh failed:", error);
      label.textContent = "Refresh failed. Pull to try again.";

      if (onError) {
        try {
          await onError(error);
        } catch (reportingError) {
          console.error(
            "Pull-to-refresh error reporting failed:",
            reportingError
          );
        }
      }

      await new Promise((resolve) => {
        window.setTimeout(resolve, 900);
      });
    } finally {
      refreshing = false;
      reset();
    }
  }

  function onTouchEnd(event) {
    if (!pulling) return;

    const touchEnded = Array.from(event.changedTouches).some(
      (touch) => touch.identifier === touchIdentifier
    );

    if (!touchEnded) return;

    const shouldRefresh = distance >= REFRESH_THRESHOLD;
    pulling = false;
    touchIdentifier = null;

    if (shouldRefresh) {
      void runRefresh();
    } else {
      reset();
    }
  }

  document.addEventListener("touchstart", onTouchStart, {
    passive: true,
  });
  document.addEventListener("touchmove", onTouchMove, {
    passive: false,
  });
  document.addEventListener("touchend", onTouchEnd, {
    passive: true,
  });
  document.addEventListener("touchcancel", reset, {
    passive: true,
  });

  return () => {
    document.removeEventListener("touchstart", onTouchStart);
    document.removeEventListener("touchmove", onTouchMove);
    document.removeEventListener("touchend", onTouchEnd);
    document.removeEventListener("touchcancel", reset);
    indicator.remove();
  };
}
