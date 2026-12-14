export function render(element: HTMLElement, trustedHtml: string): void {
  // injection-scan: allow html-sink reason=trustedHtml is a static build constant
  element.innerHTML = trustedHtml;
}
