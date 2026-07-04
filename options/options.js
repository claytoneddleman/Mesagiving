// Options shell: tab switching only in Phase 1. Tab contents are built out
// in Phases 2–7.

const tabs = Array.from(document.querySelectorAll(".tabs [role=tab]"));
const panels = Object.fromEntries(
  tabs.map((tab) => [tab.dataset.tab, document.getElementById(`tab-${tab.dataset.tab}`)])
);

function selectTab(name) {
  for (const tab of tabs) {
    const selected = tab.dataset.tab === name;
    tab.setAttribute("aria-selected", String(selected));
    panels[tab.dataset.tab].hidden = !selected;
  }
  history.replaceState(null, "", `#${name}`);
}

for (const tab of tabs) {
  tab.addEventListener("click", () => selectTab(tab.dataset.tab));
}

const initial = location.hash.slice(1);
selectTab(panels[initial] ? initial : "profiles");
