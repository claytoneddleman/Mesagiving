import { MSG } from "../shared/messages.js";

const masterToggle = document.getElementById("master-toggle");
const masterState = document.getElementById("master-state");
const dryRunToggle = document.getElementById("dryrun-toggle");
const dryRunBanner = document.getElementById("dryrun-banner");
const openOptions = document.getElementById("open-options");

function render(settings) {
  const armed = settings.masterEnabled === true;
  masterToggle.checked = armed;
  masterState.textContent = armed ? "ARMED" : "OFF";
  masterState.className = armed ? "state-on" : "state-off";

  dryRunToggle.checked = settings.dryRun === true;
  dryRunBanner.hidden = settings.dryRun !== true;
}

async function send(type, value) {
  const response = await chrome.runtime.sendMessage({ type, value });
  if (response?.ok) render(response.settings);
  return response;
}

masterToggle.addEventListener("change", () => {
  send(MSG.SET_MASTER_ENABLED, masterToggle.checked);
});

dryRunToggle.addEventListener("change", () => {
  send(MSG.SET_DRY_RUN, dryRunToggle.checked);
});

openOptions.addEventListener("click", (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});

send(MSG.GET_STATE);
