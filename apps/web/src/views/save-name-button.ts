/** Shows the Save button of a form with one name only while the field holds another name than the saved one. */
export function showSaveOnceChanged(inForm: Element | undefined, saved: string): void {
  const form = inForm?.closest("form");
  const field = form?.querySelector("input");
  if (!field) return;
  const typed = field.value.trim();
  const isChanged = typed !== "" && typed !== saved;
  form?.querySelector("[data-save-name]")?.classList.toggle("hidden", !isChanged);
}
