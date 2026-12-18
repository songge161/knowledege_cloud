// Filter and select from the full data set. Mount only the visible batches.
// The tail disconnects automatically when a view or its search results change.
export const batchSize = 24;

export function batchList(
  host,
  items,
  render,
  { initial = batchSize, after } = {},
) {
  host.replaceChildren();
  let shown = 0;
  function append(size) {
    const start = shown;
    shown = Math.min(start + size, items.length);
    host.insertAdjacentHTML(
      "beforeend",
      render(items.slice(start, shown), start),
    );
    if (shown < items.length) {
      if (!customElements.get("list-tail")) {
        customElements.define(
          "list-tail",
          class extends HTMLElement {
            connectedCallback() {
              if (!window.IntersectionObserver) return;
              this.observer = new IntersectionObserver(
                ([entry]) => {
                  if (entry.isIntersecting && this.isConnected) this.more();
                },
                { rootMargin: "120px 0px" },
              );
              this.observer.observe(this);
            }
            disconnectedCallback() {
              this.observer?.disconnect();
            }
          },
        );
      }
      const tail = document.createElement("list-tail");
      tail.innerHTML = `<button type="button">加载更多 · ${shown} / ${items.length}</button>`;
      tail.more = () => {
        if (!tail.isConnected) return;
        const clicked = tail.contains(document.activeElement);
        const last = tail.previousElementSibling;
        tail.remove();
        append(batchSize);
        if (clicked) {
          const row = last?.nextElementSibling;
          (row?.matches("button")
            ? row
            : row?.querySelector("button, input")
          )?.focus({ preventScroll: true });
        }
      };
      tail.firstElementChild.onclick = tail.more;
      host.append(tail);
    }
    after?.(shown);
  }
  append(Math.max(initial, batchSize));
}
