export function render(element: HTMLElement, trustedHtml: string): void {
  element.innerHTML = trustedHtml;
}
