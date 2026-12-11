// Приятная приглушённая палитра, сочетающаяся с фирменной темой (#1F3864 / #E6ECF4)
const PALETTE = [
  '#5B8DEF', // мягкий синий
  '#4FB286', // шалфейно-зелёный
  '#E89B54', // тёплый песочно-абрикосовый
  '#9B7EDE', // лавандовый
  '#45B3C2', // бирюзовый
  '#DF7373', // приглушённый коралловый
  '#8CB369', // оливковый
  '#D48AB8', // пыльно-розовый
  '#6B9AC4', // стальной голубой
  '#D9B44A', // мягкий охристый
  '#7A89C2', // перванш
  '#5FA8A0'  // мятно-серо-зелёный
];

let colorSeq = 0;

export function resetColorSeq() {
  colorSeq = 0;
}

export function partCss(p) {
  const idx = (p.cid ??= colorSeq++);
  if (idx < PALETTE.length) return PALETTE[idx];
  // За пределами палитры — «золотой угол» в тех же мягких тонах
  const hue = Math.round(((idx - PALETTE.length) * 137.508 + 25) % 360);
  return `hsl(${hue}, 46%, 62%)`;
}
