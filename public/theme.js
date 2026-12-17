// Run before first paint, including when a saved theme overrides the system.
window.fjordTheme = (() => {
  const key = "fjord.theme";
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  let preference = "system";

  try {
    const saved = localStorage.getItem(key);
    if (saved === "light" || saved === "dark") preference = saved;
  } catch {
    // The browser may block access to storage.
  }

  function apply() {
    const dark =
      preference === "system" ? system.matches : preference === "dark";
    root.dataset.theme = dark ? "dark" : "light";
    root.style.colorScheme = root.dataset.theme;
    themeColor.content = dark ? "#151719" : "#fbf8f5";
  }

  apply();
  system.addEventListener("change", apply);

  return {
    get preference() {
      return preference;
    },
    set(value) {
      preference = value;
      apply();
      try {
        if (value === "system") localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {
        // Keep the choice for this page even when it cannot be saved.
      }
    },
  };
})();
