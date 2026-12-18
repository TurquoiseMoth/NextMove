export const DEFAULT_ACCENT_COLOR = "#5DD1CF";

export const ACCENT_PALETTES = [
  {
    name: "Aqua",
    value: "#5DD1CF",
    token: "aqua",
    light: "#82E5DF",
    dark: "#196F70",
    pale: "#D9F5F1",
  },
  {
    name: "Blue",
    value: "#7C9EFF",
    token: "blue",
    light: "#B5C9FF",
    dark: "#273E8A",
    pale: "#E8EEFF",
  },
  {
    name: "Amber",
    value: "#F0A35A",
    token: "amber",
    light: "#FFD1A3",
    dark: "#875011",
    pale: "#FFF0D7",
  },
  {
    name: "Violet",
    value: "#C084FC",
    token: "violet",
    light: "#E0C1FF",
    dark: "#643090",
    pale: "#F1E5FC",
  },
  {
    name: "Green",
    value: "#70B77E",
    token: "green",
    light: "#B1E3B7",
    dark: "#356B40",
    pale: "#E8F7EA",
  },
  {
    name: "Rose",
    value: "#E985A8",
    token: "rose",
    light: "#F7C2D3",
    dark: "#973D5D",
    pale: "#FCEBF1",
  },
  {
    name: "Coral",
    value: "#EF8172",
    token: "coral",
    light: "#FFC1B9",
    dark: "#9B463D",
    pale: "#FFF0EE",
  },
  {
    name: "Slate",
    value: "#6E9FB7",
    token: "slate",
    light: "#C0DCE8",
    dark: "#385C6C",
    pale: "#EDF7FA",
  },
];

export function isAccentColor(value) {
  return ACCENT_PALETTES.some((palette) => palette.value === value);
}
