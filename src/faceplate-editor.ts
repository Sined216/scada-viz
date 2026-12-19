// Значения по умолчанию для типа faceplate: пустой тип (создание из панели «Библиотеки») и пустое окно.
// Типы faceplate живут в библиотеке проекта (library/faceplate/<имя>.json), а не в отдельном списке.
import { type FaceplateType, type FaceplateWindow } from './model.js';

export const emptyType = (name: string): FaceplateType => ({
  name, formatVersion: 2, version: 1,
  variables: [{ name: 'value', dataType: 'String', default: '' }],
  windows: [{ id: 'icon', title: 'Значок', kind: 'icon', width: 240, height: 150, objects: [] }],
});
export const emptyWindow = (n: number): FaceplateWindow => ({ id: `window${n}`, title: 'Окно', kind: 'control', width: 320, height: 220, objects: [] });
