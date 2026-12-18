/**
 * Shared DOM element and SVG icon helpers so views do not duplicate node-creation boilerplate.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

export function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createSvgElement(tag, attributes = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) {
    node.setAttribute(key, String(value));
  }
  return node;
}

export function createCheckSvg() {
  const icon = createSvgElement("svg", { "aria-hidden": "true", viewBox: "0 0 24 24" });
  icon.append(createSvgElement("path", { d: "m5.5 12.5 4.2 4.2L18.5 7.5" }));
  return icon;
}

export function createDeleteSvg() {
  const icon = createSvgElement("svg", { "aria-hidden": "true", viewBox: "0 0 24 24" });
  icon.append(
    createSvgElement("path", {
      d: "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3",
    }),
  );
  return icon;
}
