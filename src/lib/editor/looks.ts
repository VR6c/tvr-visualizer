import { ClipFX, ColorGrade, ColorTint, DEFAULT_GRADE } from './types';

/** One-click colour looks (grade + two-tone wash + a little post FX). */
export interface Look {
  id: string;
  label: string;
  grade: ColorGrade;
  tint?: ColorTint;
  vignette?: number;
  grain?: number;
  chroma?: number;
}

export const LOOKS: Look[] = [
  { id: 'none', label: 'None (reset)', grade: { ...DEFAULT_GRADE } },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk Teal / Magenta',
    grade: { brightness: 100, contrast: 125, saturation: 130, temperature: -15, hue: 0 },
    tint: { from: '#00e5ff', to: '#ff2bd6', amount: 0.32 },
    vignette: 0.35,
    chroma: 0.25,
  },
  {
    id: 'fire',
    label: 'Fire Orange',
    grade: { brightness: 105, contrast: 125, saturation: 125, temperature: 45, hue: -6 },
    tint: { from: '#7a0a00', to: '#ffa11a', amount: 0.3 },
    vignette: 0.45,
    grain: 0.15,
  },
  {
    id: 'chrome',
    label: 'Chrome Cold',
    grade: { brightness: 105, contrast: 135, saturation: 70, temperature: -35, hue: 0 },
    tint: { from: '#1a3350', to: '#d6e8ff', amount: 0.28 },
    vignette: 0.25,
  },
  {
    id: 'neon',
    label: 'Neon Purple',
    grade: { brightness: 100, contrast: 120, saturation: 140, temperature: -10, hue: 12 },
    tint: { from: '#2a0a6e', to: '#ff4fd8', amount: 0.3 },
    vignette: 0.3,
    chroma: 0.15,
  },
  {
    id: 'green',
    label: 'Toxic Green',
    grade: { brightness: 100, contrast: 125, saturation: 135, temperature: -10, hue: 20 },
    tint: { from: '#003b1a', to: '#8dff4a', amount: 0.3 },
    vignette: 0.35,
  },
  {
    id: 'electric',
    label: 'Electric Blue',
    grade: { brightness: 105, contrast: 130, saturation: 125, temperature: -40, hue: 0 },
    tint: { from: '#031a66', to: '#4fd0ff', amount: 0.32 },
    vignette: 0.3,
    chroma: 0.2,
  },
  {
    id: 'gold',
    label: 'Golden Glow',
    grade: { brightness: 106, contrast: 110, saturation: 115, temperature: 40, hue: -4 },
    tint: { from: '#5a3300', to: '#ffd36b', amount: 0.26 },
    vignette: 0.3,
    grain: 0.08,
  },
  {
    id: 'pink',
    label: 'Pink Y2K',
    grade: { brightness: 108, contrast: 105, saturation: 125, temperature: 10, hue: 0 },
    tint: { from: '#7a0a4a', to: '#ffb3e6', amount: 0.28 },
    vignette: 0.2,
  },
  {
    id: 'redcity',
    label: 'Street Punch',
    grade: { brightness: 100, contrast: 135, saturation: 125, temperature: 8, hue: 0 },
    vignette: 0.3,
    chroma: 0.18,
  },
  {
    id: 'noir',
    label: 'Mono Noir',
    grade: { brightness: 100, contrast: 145, saturation: 0, temperature: 0, hue: 0 },
    vignette: 0.55,
    grain: 0.3,
  },
];

export function lookPatch(look: Look): Partial<ClipFX> {
  return {
    grade: { ...look.grade },
    tint: look.tint ? { ...look.tint } : undefined,
    vignette: look.vignette ?? 0,
    grain: look.grain ?? 0,
    chroma: look.chroma ?? 0,
  };
}
