# modules/viz — прототип модуля визуализации (показ + зачаток редактирования)

Реальный модуль визуализации, подключаемый к ядру и Engineering, а не отдельный спайк.
Владеет форматом экрана (`provides: screen-format@1`), поставляет клиентскую часть для
**runtime** (операторская страница) и для **Engineering** (редактор «Экран»).

## Что сделано

| Слой | Файлы | Что даёт |
|---|---|---|
| Формат экрана v1 | `schemas/screen.json`, `src/model.ts` | `{name,width,height,background,objects[]}`; объект = `{name,type,x,y,width?,height?,props?,dynamics?,events?}`. Динамика: `tag`, `ranges`, `expression`. |
| Рендерер | `src/renderer.ts`, `src/expr.ts` | JSON → один общий `<svg>`. Объекты — SVG в light DOM; shadow DOM только на хосте `<scada-screen>`. Безопасный мини-парсер выражений (без `eval`). |
| Runtime | `src/operator.ts`, `src/operator.html` | Вход → список экранов из `/api/sections/viz` → WS `/ws` (subscribe/write/data) → живые значения. |
| Engineering | `src/engineering.ts` | Узел «Экраны», редактор «Экран»: палитра объектов, выбор/перетаскивание на холсте, панель «Свойства», предпросмотр на имитации, сохранение через `ctx.project`. |
| Ядро | `packages/core/src/api/server.ts` | Раздача `/modules/<id>/<ver>/client/*` в runtime, `GET /api/sections/:moduleId`, `/operator` → клиент модуля. |
| Сборка | `scripts/build-viz.mjs`, рут `package.json`/`tsconfig.json`, `.gitignore` | `npm run build` собирает `client/operator.js`, `client/engineering.js`, `client/operator.html`. |

Экраны в проекте: `modules/viz/screens/<имя>.json` (по файлу на экран).
Демо-экран: `examples/demo-viz/modules/viz/screens/mnemo-1.json` (теги симулятора `dbDataTest_AO01`, `VA01`).

## Запуск

```bash
npm run build
# runtime с демо-проектом и модулем в режиме разработки:
SCADA_CONFIG=<пусто> SCADA_DATA_DIR=<scratch>/rt SCADA_PORT=8891 SCADA_TLS=0 \
SCADA_INITIAL_PROJECT=<repo>/examples/demo-viz \
SCADA_DEV_MODULES=<repo>/modules/driver-sim,<repo>/modules/viz \
SCADA_BOOTSTRAP_USERS='admin:admin123:admin' node packages/core/dist/src/main.js
# оператор: http://127.0.0.1:8891/operator  (логин admin / admin123)
# Engineering: SCADA_MODE=engineering … projects/<имя>/work/ с файлами демо-проекта
```

## Проверено в реальном браузере (Chromium)

- **Runtime/оператор:** вход, список экранов, рендер 23 групп/14 объектов, значения по WS меняются
  (100 % → 65 %), аварийный эллипс появляется при `rValue > 80` и исчезает, запись по кнопке
  меняет `iMode` (индикатор зелёный ↔ янтарный).
- **Engineering:** узел «Экраны» → «mnemo-1» открывается в редакторе; палитра добавляет объект
  (14 → 15, звёздочка);
  выбор объект → 6 полей в панели «Свойства»; правка текста меняет модель; перетаскивание меняет
  x/y (40,36 → 140,135); Ctrl+S снимает dirty и пишет файл на сервере; предпросмотр показывает
  живые значения на имитации.
- `npm run build`, `npm run typecheck`, `npm run lint` — чисто.

## Ограничения / что дальше

- Faceplate `AnalogOutput` пока захардкожен в `renderer.ts` как вид; вынос в
  `modules/viz/faceplates/<имя>.json` (§6.2) — следующий шаг.
- `visible`/позиция/размер уже обычные свойства с динамикой; редактор пока правит только
 `x/y/width/height/props`, не сами выражения динамики (нужен редактор выражений).
- Один экран = один файл; список экранов берётся из раздела модуля, который ядро грузит в
  `model.sections.viz` без проверки содержимого (схема `schemas/screen.json` пока не подключена
  к валидации ядра — проверка редактором/отдельным шагом).
- Первый этап — «показ + зачаток редактирования», как согласовано. Полноценный редактор холста
  (слои, выравнивание, привязка тегов через общий диалог, отмена на уровне проекта) — отдельная работа.
