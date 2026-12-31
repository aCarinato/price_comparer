import { browser } from "wxt/browser";
import type { ProgressSummary } from "../../batch/execution-window";

const back = document.querySelector<HTMLButtonElement>("#back")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;
const notice = document.querySelector("#notice")!;
const bar = document.querySelector("progress")!;
const heading = document.querySelector("h1")!;
const intro = document.querySelector("#intro")!;
const originalIntro = intro.textContent;
const details = document.querySelector<HTMLElement>(".total")!;
let revision = 0;
let connected = false;

function unavailable() {
  heading.textContent = "Nessuna ricerca collegata";
  details.hidden = true;
  intro.textContent = "Se hai ricaricato questa pagina, la ricerca si è interrotta. Verifica lo stato nella scheda originale di Ricambi Chiari.";
  document.querySelector("#suppliers")!.replaceChildren();
  document.querySelector("aside")!.hidden = true;
  back.disabled = cancel.disabled = true;
}

async function refresh() {
  const current = ++revision;
  const state: ProgressSummary | false = await browser.runtime.sendMessage("READ_PROGRESS").catch(() => false);
  if (current !== revision) return;
  if (!state) {
    if (connected) unavailable();
    return;
  }
  if (details.hidden) {
    details.hidden = false;
    heading.textContent = "Ricerca in corso";
    intro.textContent = originalIntro;
    document.querySelector("aside")!.hidden = false;
  }
  connected = true;
  const { total, pending, running, completed, suspended } = state.counts;
  intro.textContent = state.suppliers.some(s => s.name === "Granit" && (s.counts.running || s.counts.pending))
    ? "Chrome seleziona Granit per ogni codice. Lascia questa finestra visibile senza cambiare scheda." : originalIntro;
  bar.max = total;
  bar.value = total - pending - running - suspended;
  document.querySelector("#total")!.textContent = `${bar.value} di ${total} ricerche concluse · ${completed} completate`;
  const rows = state.suppliers.map(({ name, counts }) => {
    const row = document.createElement("article");
    const title = document.createElement("strong");
    title.textContent = name;
    const status = document.createElement("span");
    const done = counts.total - counts.pending - counts.running - counts.suspended;
    const labels = [`${done} di ${counts.total} concluse`];
    if (counts.running) labels.push("In corso");
    else if (counts.pending) labels.push(name === "Granit" && done > 0
      ? "La ricerca prosegue automaticamente" : "In attesa");
    if (counts.failed) labels.push(`Errori ${counts.failed}`);
    if (counts.intervention) labels.push(`Da verificare ${counts.intervention}`);
    if (counts.interrupted) labels.push(`Interrotte ${counts.interrupted}`);
    if (counts.suspended) labels.push(`Sospese ${counts.suspended}`);
    if (counts.storage_limit) labels.push(`Non salvate ${counts.storage_limit}`);
    if (counts.failed || counts.intervention || counts.interrupted || counts.suspended || counts.storage_limit) status.className = "warning";
    status.textContent = labels.join(" · ");
    row.append(title, status);
    return row;
  });
  document.querySelector("#suppliers")!.replaceChildren(...rows);
  if (bar.value < total) back.disabled = cancel.disabled = false;
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === browser.runtime.id && message === "PROGRESS_CHANGED") void refresh();
});
void refresh();
setTimeout(() => { if (!connected) unavailable(); }, 10_000);

for (const button of [back, cancel]) {
  button.addEventListener("click", async event => {
    if (!event.isTrusted) return;
    button.disabled = true;
    notice.textContent = "";
    const ok = await browser.runtime.sendMessage(button === back ? "RETURN_TO_APP" : "CANCEL_FROM_PROGRESS").catch(() => false);
    if (!ok) notice.textContent = button === back
      ? "La scheda originale non risponde. Torna manualmente alla finestra principale."
      : "Impossibile annullare da questa scheda. Verifica lo stato nell’app.";
    button.disabled = details.hidden;
  });
}
