export function bindClick(
  root: ParentNode,
  selector: string,
  callback: (event: MouseEvent) => void,
): void {
  root.querySelector(selector)?.addEventListener('click', callback as EventListener);
}
