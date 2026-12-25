// Значения по умолчанию для типа faceplate: пустой тип (создание из панели «Библиотеки»).
// Типы faceplate живут в библиотеке проекта (library/faceplate/<имя>.json), а не в отдельном списке.
import { type FaceplateType } from './model.js';

export const emptyType = (name: string): FaceplateType => ({
  name, formatVersion: 3, version: 1,
  variables: [{ name: 'value', dataType: 'String', default: '' }],
  width: 240, height: 150, objects: [],
});
