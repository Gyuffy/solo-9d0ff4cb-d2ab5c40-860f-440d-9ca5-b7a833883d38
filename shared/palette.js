// 画稿使用的固定调色板。颜色以 id 存储，客户端负责映射成色值。
export const PALETTE = [
  { id: 'coral', name: '珊瑚红', hex: '#df5f5f' },
  { id: 'amber', name: '琥珀黄', hex: '#e6a23c' },
  { id: 'leaf', name: '草绿', hex: '#4fa96a' },
  { id: 'sky', name: '天蓝', hex: '#4a90d9' },
  { id: 'violet', name: '紫罗兰', hex: '#8e6bbf' },
  { id: 'rose', name: '玫红', hex: '#d96aa6' },
  { id: 'teal', name: '青绿', hex: '#3fa8a0' },
  { id: 'brown', name: '赭褐', hex: '#9b7653' },
];

export const COLOR_IDS = PALETTE.map((color) => color.id);

export function colorById(id) {
  return PALETTE.find((color) => color.id === id) ?? null;
}
