# Nexum CRM — AGENTS.md

## Idioma de Respuesta
Las respuestas del agente siempre deben estar en **español**.

## Stack
- **Frontend:** React 18 + TypeScript 4.9 + MUI 5 + Redux Toolkit + Recharts. CRA (react-scripts 5).
- **Backend:** Express 5 + TypeScript 5.9 + TypeORM 0.3 + MySQL 8.0. ts-node-dev for dev, tsc to build.
- **Infra:** Docker Compose (db:3307, backend:3010, frontend:8095), Nginx reverse-proxy in frontend container.
- **CI:** GitHub Actions — push to master → build frontend on runner (Node 18, `npm ci && npm run build` with `REACT_APP_API_URL=/api`) → `appleboy/scp-action` to copy build to VPS → `appleboy/ssh-action` to `docker cp` into running container. Antiguamente la RAM libre del VPS (~312Mi) era insuficiente para el build de React, por eso se compilaba en el runner y se inyectaba vía `docker cp`; **desde 2026-09-24 el VPS tiene 5.9GB de RAM (~2.7GB libres + 5.3GB swap) y SÍ permite build nativo en producción** (verificado). CI sigue siendo el flujo canónico para deploys por push.

## Dev Commands
```bash
# Backend
cd backend && npm run dev          # ts-node-dev --respawn --transpile-only src/index.ts
npm run build                       # tsc
npm run migration:run               # typeorm migration:run -d src/config/database.ts

# Frontend
cd frontend && npm start            # react-scripts start (port 3000)
npm run build                       # react-scripts build (output: build/)

# Docker (full stack)
docker compose up -d
docker compose build frontend && docker compose up -d frontend   # rebuild only frontend
```

## Project Structure
```
CRM-2025/
  backend/src/
    config/database.ts        → AppDataSource (TypeORM, synchronize: false)
    entities/                 → 28 TypeORM entities (PascalCase)
    controllers/              → 33 controllers (PascalCase, static or instance methods)
    routes/                   → 32 route files (kebab-case), register in backend/src/index.ts
    middlewares/              → auth.middleware.ts, roles.middleware.ts, apiKey.middleware.ts, rateLimit.middleware.ts
    services/                 → 9: OltService, OltSchedulerService, OltStatusSyncService, OltBackupService, OltHealthMonitorService, GeocodingService, NotificationService…
    migrations/               → 52 timestamped migrations
    scripts/                  → 23 utility scripts (seeders, import CSV, geocode, debug)
  frontend/src/
    components/               → Organized by module: clients/, billing/, admin/, network/, map/, etc.
    services/                 → 25 service files, each exports a class or singleton
    routes/index.tsx          → createBrowserRouter with PrivateRoute wrapper
    utils/axiosConfig.ts      → JWT interceptor (auto-attach Bearer token, auto-refresh on 401)
    types/                    → TypeScript interfaces
    App.tsx                   → Layout (sidebar + header + <Outlet/>)
    theme.ts                  → MUI theme customization
```
Archivos sueltos en la raíz (`memory.md`, `n8n_workflows.json`, `build.zip`, `chatwoot_*.txt`, `backend-dev.log`, `informe-hallazgos-e2e-playwright.md`) son restos de sesiones, **no** fuente: no borrar sin preguntar. No hay `README.md` ni `opencode.json`.

## Backend Route Registration Pattern
Routes are registered in `backend/src/index.ts` with one of these auth levels:
```typescript
app.use("/api/auth", publicRoutes);                              // No auth
app.use("/api/n8n", apiKeyMiddleware, n8nIntegrationRoutes);     // x-api-key header
app.use("/api/roles", authMiddleware, requireRoles('admin'), ...); // JWT + role check
app.use("/api/clients", authMiddleware, ...);                    // JWT only
```

## Adding a New Module (Backend → Frontend order)
1. **Entity** `backend/src/entities/MyModule.ts` — TypeORM decorators
2. **Migration** `backend/src/migrations/<timestamp>-CreateMyModuleTable.ts` → run `npm run migration:run`
3. **Controller** `backend/src/controllers/MyModuleController.ts` — static or instance methods
4. **Routes** `backend/src/routes/my-module.ts` — express.Router(), attach authMiddleware
5. **Register** in `backend/src/index.ts` — `app.use("/api/my-module", authMiddleware, myModuleRoutes);`
6. **Service** `frontend/src/services/MyModuleService.ts` — axios calls (axios already has JWT interceptor)
7. **Component** `frontend/src/components/admin/MyModuleManager.tsx` — MUI component
8. **Route** `frontend/src/routes/index.tsx` — add path under the PrivateRoute-wrapped App
9. **Menu** `frontend/src/App.tsx` — add ListItem in the sidebar (with hasPermission check)

## Frontend Auth / API Conventions
- **JWT auto-attach:** `frontend/src/utils/axiosConfig.ts` — request interceptor adds `Authorization: Bearer <token>`.
- **Auto-refresh on 401:** response interceptor catches 401, calls refresh, retries. On failure → redirects to `/login`.
- **Permission checks:** `AuthService.hasPermission('clients.list.view')` — checks user.roles[].permissions.includes().
- **API URL:** `process.env.REACT_APP_API_URL || 'http://localhost:3001/api'`.

## Backend Auth Middleware
- `authMiddleware` → verifies JWT from `Authorization: Bearer <token>`, attaches `req.user` (User entity with roles).
- `AuthRequest` extends Express `Request` with `user?: User` and `userId?: number`.
- `requireRoles('admin', ...)` → after authMiddleware, checks user has at least one of the listed role names.
- `apiKeyMiddleware` → checks `x-api-key` header against `process.env.N8N_API_KEY` (for n8n webhooks).

## Key Conventions
- **Backend:** PascalCase for entities, controllers, services. kebab-case for route files.
- **Frontend:** PascalCase for components, CamelCase for service files.
- **Controllers:** either static methods (e.g. `AvisoController.getAll`) or instance methods (e.g. `new NotificationController().getAll`). Check existing pattern before adding new one.
- **Frontend services:** singleton class (e.g. `new AuthService()`) or object literal (e.g. `PromotionService = { getAll: ... }`). Both coexist.
- **DB migrations only** — `synchronize: false` in TypeORM config. Never change schema directly.

## Key Discrepancies / Gotchas
- **Frontend services** sometimes manually set `Authorization` header even though the axios interceptor already does it. Don't rely on this — both patterns work but the interceptor is the canonical one.
- **Backend listens on `process.env.PORT || 3001`** in code, but Docker exposes port 3010. The .env.example says PORT=3010.
- **Some routes use `requireRoles('admin')`** (e.g. `/api/roles`), most use only `authMiddleware`.
- **N8n integration** uses `apiKeyMiddleware` (checks `x-api-key`), routes under `/api/n8n`.
- **OLT routes** (`/api/olt`) are registered *without* authMiddleware in index.ts (the OLT router handles auth internally).
- **No lint/format config** exists (.eslintrc, .prettierrc, .editorconfig are absent).

## WhatsApp Payment Receipts Pipeline (Evolution → Chatwoot → n8n → Gemini)

> Detalles completos en el skill `.opencode/skills/evolution-chatwoot-payments/SKILL.md`. Resumen de referencia rápida:

- **Workflow activo:** `IMV - Soportes de Pago (Gemini)` id `H2YRscVbeB19GaQ6` (webhook `soporte-pago`, 18 nodos). Webhook Chatwoot (inbox 5, cuenta 1) → `If -PRUEBAS` (solo `+573006143054`) → dedup por `messageId` → Gemini OCR → `Consultar Deuda en CRM` → registrar/responder.
- **Clientes de prueba:** `3006143054` = cliente ID 73 "PRUEBAS".
- **Instancias Evolution (2026-08-06):** `imv_chatwoot2` (Chatwoot `enabled:false` — apagado para eliminar duplicados) y `imv_chatwoot3` (Chatwoot `enabled:true` — canónica; token `<EVOLUTION_TOKEN_imv_chatwoot3: ver .env del VPS>`). Ambas conectadas al número `573334006212`.
- **Desactivar Chatwoot en una instancia:** `POST /chatwoot/set/{instance}` (auth header `apikey` = `<EVOLUTION_GLOBAL_KEY: ver .env del VPS>` o token de instancia). Body requiere `enabled, accountId, token, url, signMsg, reopenConversation, conversationPending`. **No** está en la doc oficial de Evolution — solo en el bundle.
- **Evolution API URL:** `http://imvevoapi.duckdns.org:8080` (HTTP; HTTPS da timeout).
- **Gemini:** NO usar Files API (`/upload/v1beta/files` da 400 intermitente fuera de try/catch). Usar `inline_data` base64 en `/v1beta/models/gemini-3-flash-preview:generateContent`. **La key está HARDCODEADA en el nodo `Preparar Llamada a Gemini`** (`const GEMINI_KEY = 'AQ.Ab8RN6…'`) — no hay `GEMINI_API_KEY` en ningún `.env` ni en el env del contenedor `n8n`. Si Gemini devuelve **`401 ACCOUNT_STATE_INVALID` ("The bound service account is deleted or disabled")**, la cuenta/servicio dueño de la key fue borrado o deshabilitado: generar una key nueva en Google AI Studio y reemplazarla con `n8n_update_partial_workflow` (`updateNode` → `parameters.jsCode`), luego verificar con `n8n_get_workflow mode:'active'` que la versión publicada la tenga. Síntoma en producción: el nodo cae en su `fallback` (`esComprobante:false` + `_geminiError`), el IF manda a `¿Cliente sugiere pago?` → false → **silencio total**: no hay respuesta, ni consulta al CRM, ni pago registrado (los agentes terminan confirmando a mano). Ocurrió el 2026-10-30 (2 comprobantes perdidos: Sandra conv 653 y John Jairo conv 761).
- **`Consultar Deuda en CRM`** tiene `onError: "continueRegularOutput"` a nivel de **nodo** (un 404 "Client not found" fluye a la rama "Cliente No Encontrado" en vez de romper el workflow). No existe `parameters.options.onError` en httpRequest v4.2.
- **Backend envíos:** `OltHealthMonitorService.ts` usa `EVOLUTION_INSTANCE_NAME` → **migrado a `imv_chatwoot3`** (2026-08-06). Compose VPS: `/home/ubuntu/imv_crm/docker-compose.yml`. Deploy = `scp` fuente + `docker compose build backend` + `up -d backend`.
- **Patch bundle Evolution (crash LID):** `/evolution/dist/main.js`, reemplazo `i=t&&!o?(e.key.remoteJidAlt||e.key.remoteJid):e.key.remoteJid`, backup `.bak-lidfix`. Reiniciar `evolution_api` tras parchear.
- **register-payment — fix ER_DUP_ENTRY (2026-09-09):** `payments.externalId` tiene constraint **UNIQUE**. Si el `reference` del comprobante ya quedó registrado en otro pago (las referencias se reutilizan entre meses/clientes; caso real: `91247868017` de ANGELA MOLINA = el mismo que el pago 651 del cliente 76 en marzo-2026), el `save` lanzaba 1062 → el workflow moría con **500 "Internal server error processing payment"** y el cliente nunca quedaba registrado/confirmado. Fix en `N8nIntegrationController.ts` `registerPayment`: `try { externalId = reference } catch (ER_DUP_ENTRY) { externalId = WHATSAPP-${Date.now()}; save }`. Harold Ocampo (85) registró OK con `M03975747`; Ángela (60) fallaba. Nunca borrar la UNIQUE: da dedup real.
- **Gotcha enum `paymentMethod` (2026-10-30):** en `payments` es ENUM(`efectivo`,`nequi`,`bancolombia`,`daviplata`,`transferencia`,`otro`). Enviar `whatsapp_integration` (u otro valor fuera de la lista) a `POST /api/n8n/register-payment` explota con `Data truncated for column 'paymentMethod'` → **500 "Internal server error processing payment"** y el pago NO queda registrado. El workflow no lo sufre porque manda `$json.metodo`, que Gemini devuelve como `bancolombia`. Al registrar a mano, usar uno de los 6 valores válidos.
- **Node n8n "Responder: Monto No Coincide" (H2YRscVbeB19GaQ6):** tenía una IIFE multilínea en la expresión del body → **"invalid syntax"** (`Expression.renderExpression`) cada vez que el monto del comprobante no coincidía (ejecución 21562). Reescribida como concatenación simple de una línea (sin IIFE). Lección: NO usar IIFEs/funciones multilínea complejas dentro de expresiones `{{ }}` de n8n.
- **Resiliencia Gemini en el OCR de comprobantes (2026-12-02):** el nodo `Preparar Llamada a Gemini` ahora usa una **cadena de modelos** (`gemini-flash-lite-latest` → `gemini-3.5-flash-lite` → `gemini-3.8-flash`, todas con free tier), 2 intentos en el primero y 1 en los demás, `timeout` **60s** y deadline global 150s. Antes usaba `gemini-3-flash-preview` con 3 reintentos de 30s: ese modelo devuelve **503 UNAVAILABLE** o **cuelga >120s** (3 timeouts = 99s) y caía al fallback, que mandaba al cliente el mensaje "Hola, recibimos tu imagen… envía una foto clara del comprobante" (caso CÉSAR BENAVIDES 142, 2026-12-02: comprobante Nequi válido de $56.300 que quedó sin registrar y el cliente recibió la respuesta equivocada **dos veces**). Medición con ese mismo comprobante: `gemini-flash-lite-latest` 1,3s y `gemini-3.5-flash-lite` 7,8s, ambas con OCR correcto (56300 / M09073728 / 0,98). Además `¿Cliente sugiere pago?` ahora exige `!$json._geminiError`, y su rama false pasa por **`¿Falló Gemini?` → `Etiquetar Conversación: OCR Falló`** (etiqueta `ocr-fallo`; se crearon `ocr-fallo` y `pagado`, que no existían en la cuenta 1) para que el agente vea en Chatwoot que el OCR falló; ya no se le dice al cliente que su soporte "no parece comprobante" cuando el error fue del modelo. Pendiente: dedup entre el webhook de Evolution directo y el de Chatwoot (el mismo mensaje dispara 2 ejecuciones = 2 respuestas).
- **PDFs aceptados + fusión de contactos duplicados en Chatwoot (2026-12-07):** `Extraer Datos del Mensaje` solo aceptaba `imageMessage`; los `documentMessage`/`documentWithCaptionMessage` (PDF de Davivienda que manda ELKIN FONTANILLLA todos los meses) salían con `hasImageAttachment=false` y morían en `¿Tiene imagen adjunta?` sin llamar a Gemini. Ahora ambos tipos cuentan como adjunto (`shouldProcess`) y la rama Evolution los descarga por `getBase64FromMediaMessage`; el nodo de Gemini ya mapeaba `application/pdf`. Orden de modelos actualizado a `gemini-3.5-flash-lite` → `gemini-flash-lite-latest` → `gemini-3.8-flash` (el `-latest` dio 503 el 2026-12-07 mientras 3.5 respondía). **Causa raíz del "los mensajes del cliente no aparecen en Chatwoot":** contactos duplicados por LID — Evolution no encontraba conversación (`Contact not created or found` → `conversation not found`) y descartaba el mensaje. Se fusionaron **128 contactos en 111 teléfonos** con `ContactMergeAction` (base = el de identifier tipo teléfono, si no el de id menor; mergees = identifier LID `^[0-9]{14,}@` o vacío). Gotcha: la validación `phone_number` única revienta (`Phone number has already been taken`) mientras otro duplicado conserve el teléfono → hay que limpiar `phone_number` de los mergees con `update_columns` antes de fusionar, y restaurarlo si la fusión falla. Quedan **0 teléfonos duplicados**, 540 conversaciones y 29.331 mensajes intactos. Backup previo: `/home/ubuntu/backups/chatwoot-premerge-20261207-1040.sql.gz`. Scripts en `/tmp/merge_contacts{,2,3}.rb` (dentro de `chatwoot_app`; no persistente). Los `.pdf` de Chatwoot también entran por la rama `attachments` (ya incluía `pdf` en `imageExts`).
- **Marcar el comprobante como leído (2026-12-07):** al confirmar un pago, después de `Responder Éxito en Chatwoot` → `Etiquetar Conversación: Pagado` → `Marcar Leído en Chatwoot` (`update_last_seen`, que solo mueve `agent_last_seen_at`), el nuevo nodo **`Marcar Leído en WhatsApp`** hace `POST http://evolution_api:8080/chat/markMessageAsRead/imv_chatwoot3` con `{"readMessages":[{remoteJid, fromMe:false, id}]}` (`onError: continueRegularOutput`). `Extraer Datos del Mensaje` ahora exporta `waMessageId` (`source_id` sin el prefijo `WAID:`) y `waRemoteJid` (identifier del contacto, o `key.remoteJid` en la rama Evolution). Verificado con dos claves reales: `212115650527296@lid` y `573138349137@s.whatsapp.net` → ambos `{"read":"success"}` y el mensaje pasa a `status=READ` en la tabla `Message` de Evolution. Límite: solo corre en la rama de pago confirmado; en la rama de Evolution directo (sin `conversationId`) el flujo muere antes en `Responder Éxito en Chatwoot` (sigue pendiente el dedup/reply por esa vía).
- **Corte automático día 7 — errores visibles y casos sin cortar (2026-12-15):** el 7-dic el corte (workflow `fBzauvKMgUi75jNH`, ejecución 42976) intentó suspender a ESCARLA BRACHO (cliente 131, inst 123) y falló con `Error OLT: Faltan ponId/onuId en la instalación` (el `Errores: 1` del reporte; el `ponId/onuId` se llenó recién el 12-dic en una carga en lote de 9 instalaciones). Se suspendió a mano (12/15) desactivando la ONU y poniendo instancia/cliente en `suspendido` (`recordPaymentSuspension` → `service_suspensions` tipo `falta_pago`). `Armar Resumen` del workflow ahora lista los **errores con cliente+instalación+motivo** bajo `⚠️ REVISAR Y SUSPENDER MANUAL` y el nodo `Suspender Morosos (OLT)` tiene `onError: continueRegularOutput` para avisar también si falla la llamada completa. **Casos similares detectados:** (a) cliente 144 JESÚS ANTONIO MUÑOZ — omitido el 7-dic por "Tiene pago registrado": el filtro `paidClientIds` de `processSuspensions` no excluye `paymentType != 'monthly'` y contó como pagado noviembre el cobro de instalación (pago 1313, `installation`, $50.000) mientras la factura mensual (1419, $64.000) sigue pendiente; (b) conciliación CRM vs OLT (`onu_list_get` paginado vía `http://192.168.1.94:8080` desde el PC admin — login con `--data-binary @file` o curl devuelve `{}`): instalaciones en `suspendido` con ONU `ControlFlag=1` → inst 12/cliente 12 (DEIBY FLÓREZ), inst 111/cliente 118 (ANGEY ESCUDERO) desde sep-2026 y inst 44/cliente 44 (ANYELA PATRICIA) desde 7-dic; (c) 5 clientes (21, 27, 44, 124, 128) con instalación `suspendido` pero `clients.status='activo'` porque `InstallationSubscriber.afterUpdate` exige `installation.client` y `processSuspensions` carga las instalaciones por `client.installations` (sin back-reference) → el sync nunca corre en el corte automático. **Resuelto 12/15:** ONUs desconectadas en OLT para inst 12/cliente 12, inst 111/cliente 118 e inst 138/cliente 144 (Jesús; nueva suspensión `falta_pago`); ANYELA (cliente 44) reaparece: había pagado $60.000 el 7-dic (ref M23797167) y el bot le contestó "tu pago ya fue registrado" desde la rama `Monto No Coincide` porque `totalDebt=0` (no existía factura de noviembre para ella, nunca se registró el pago), pero su ONU sí estaba activa; se corrigió el CRM (inst 44 `activo`, `suspendedAt=NULL`, suspensión 2 cerrada 2026-12-15). **Factura noviembre de Anyela:** no existía porque al generar la facturación ella estaba `suspendido` desde el 7-nov sin registro en `service_suspensions` (la tabla se creó el 4-dic) → el generador la omitió; el bot el 7-dic vio `totalDebt=0` y respondió "tu pago ya fue registrado" sin registrar nada. Se creó a mano el pago **1432** (noviembre 2026, $60.000, vence 5-dic) y se registró el pago el 7-dic por Nequi (ref `M23797167`). Ojo: `computeInstallationsAmount(44, 2026, 10)` con la suspensión 7-nov→15-dic daría $14.000 (y diciembre $32.000); se facturó a tarifa plena acorde a lo pagado. También se alineó `clients.status='suspendido'` en 21, 27, 124 y 128 (instalaciones ya suspendidas/ONUs apagadas desde el corte); conciliación cliente↔instalación sin diferencias.
- **Pagos parciales (MEJORA PENDIENTE, 2026-12-01):** el flujo de WhatsApp rechaza el primer comprobante cuando el cliente paga el mes en 2 partes (caso JANETH GÓMEZ AVALO 134: $43.300 + $6.600 = $49.900), porque `¿Monto coincide con deuda?` compara el monto del comprobante contra la deuda total (`pendingAmount`). Hoy se maneja manual (registrar el total + nota "pago en 2 partes"). Pendiente: acumular pagos parciales del mismo mes (o registrar un abono parcial) en vez de responder "Monto No Coincide" al primero — requiere cambios en `Consultar Deuda en CRM`/`Combinar Datos CRM + Pago` para exponer un saldo parcial y en `Registrar Pago en CRM` para aceptar abonos.
- **Silencio para imágenes no-comprobante sin contexto de pago (2026-09-17, H2YRscVbeB19GaQ6):** antes, Toda imagen clasificada por Gemini como no-comprobante disparaba la respuesta automática "ola, recibimos tu imagen. 📎...". Ahora: la rama **false** de `¿Es comprobante válido?` alimenta un **nuevo IF `¿Cliente sugiere pago?`** (id `e7d42d1a-97c0-406c-81b7-0a9331491f4f`) que evalúa `{{ $json.textSuggestsPayment }}` (keywords: pago/soporte/comprobante/transferencia/nequi/bancolombia/daviplata/recibo/consignacion). Rama true → `Responder: No Parece Comprobante`; rama false → **silencio** (el agente revisa en Chatwoot). Además: (1) `Preparar Llamada a Gemini` ahora PROPAGA `textSuggestsPayment` en su salida (antes quedaba perdido — ese nodo reconstruye su JSON desde cero); (2) `¿Es comprobante válido?` ahora exige 3 condiciones AND: `esComprobante=true` + `monto>0` + `confianzaAlta=true` (confianza ≥ 0.7). Lección: al insertar un IF entre ramas, verificar que el campo usado (textSuggestsPayment) sobreviva el camino completo; modificar vía `n8n_update_partial_workflow` con `validateOnly` primero y `branch="true"/"false"` (un `sourceIndex` desincronizado rompe la lógica de ramas).
- **Reactivación automática tras pago extemporáneo (2026-09-10):** `registerPayment` (n8n WhatsApp) y `registerPayment`/`bulkMarkPaid` (billing mensual) llaman `restoreServiceForClient(client.id)` (`OltStatusSyncService.ts:85`) tras marcar el pago. Valida deuda: NO reactiva si quedan facturas `pendiente/vencido` con `dueDate <= hoy`; si la deuda está saldada, reactiva instalaciones `suspendido` vía OLT (`OltService.activateOnu` = `onu_deactive {ControlFlag:1}`) y pone `serviceStatus='activo'` + `suspendedAt=NULL`. El `InstallationSubscriber` (`afterUpdate`) sincroniza `client.status='activo'`. Verificado 2026-09-10 con cliente 91 (inst #86): instalación y cliente quedaron `activo`; antes fallaba porque `activateOnu` usaba `onu_manual_add` (code:3).
- **Backups de workflows n8n sin usar (2026-09-24):** los 12 workflows inactivos archivables (predecesores/experimentos: pipeline "Robusto", "Pagos WhatsApp con OCR", "Chatwoot → CRM", agentes IA viejos, recordatorios legacy, "desactivación OLT", etc.) fueron exportados vía public API (`GET {N8N_API_URL}/workflows/{id}`) a JSON **importables desde la UI de n8n** (Settings → Import from File, o pegar el JSON en el editor) en `.opencode/workflow-backups/` (nombres `<slug> [<workflowId>].json`). Al importar, las credenciales se re-emparejan por tipo/nombre (el `id` de credential no se conserva). **No se eliminaron de n8n** (el tool `n8n_delete_workflow` solo permite borrado permanente; el usuario canceló esa opción). `N8N_API_URL`/`N8N_API_KEY` viven en `~/.config/opencode/opencode.jsonc` (MCP n8n-mcp).
- **Patch LID perdido y reaplicado + fix `findContactByIdentifier` (2026-09-30):** los test del número de prueba (`3006143054` = LID `250808943771731@lid` = cliente 73) seguían sin llegar porque (1) el patch LID de `/evolution/dist/main.js` se había **perdido** (contenedor recreado → bundle revertido a `i=t&&!o?e.key.remoteJidAlt:e.key.remoteJid`, sin fallback) y (2) un **bug de Evolution v2.3.7** en `ChatwootService.findContactByIdentifier`: cuando `createContact` recibe `422` por identifier ya existente (contacto 235 `250808943771731@lid`), el fallback llamaba `t.get("contacts/search",...)` y `t.post("contacts/filter",...)` — métodos que **no existen** en el SDK `@figuro/chatwoot-sdk` (expone `contacts.search|create|update`, `.get` no es función) → `TypeError: t.get is not a function` → "conversation not found" → el mensaje moría sin llegar a Chatwoot/n8n. Fix aplicado en el bundle: `let o=await t.contacts.search({accountId:this.provider.accountId,q:e,sort:"name"})` (search SÍ mapea `contacts/search?q=&sort=` con `{payload:[...]}` **plano**, sin `.data`) y el filtro vía `(0,Ut.request)(config,{method:"POST",url:`/api/v1/accounts/${accountId}/contacts/filter`,body:{payload:[...]}})` (como ya hace `findContact`). **Gotcha crítico:** al patchear el bundle con python/sed, NO usar `\`` escapado para template literals — deja `url:\`/api...` y rompe la sintaxis (`node --check` falla). Reemplazos verificados: `t.contacts.search` x2, `contacts/filter` x2, `t.get(` stale = 0. Backups in-container: `/evolution/dist/main.js.bak-lidfix`, `.bak-tgetfix`, `.bak-tgetfix-broken` (el `.bak-tgetfix-broken` es el intento malformado con `\`` — no restaurar). Tras el fix, un mensaje LID sin `remoteJidAlt` que encuentra al contacto 235 (identifier `@lid`, phone `+573006143054`) fluye con el número real → n8n encuentra al cliente. **Test E2E completado y verificado 2026-09-30:** reenvío desde `3006143054` con `331fdbee-b2e4-4822-bb22-054650f4aeb8` → ejec n8n 22837 `H2YRscVbeB19GaQ6` → OCR comprobante válido → `Consultar Deuda en CRM` (cliente 73, $45.000, periodo julio) → `Registrar Pago en CRM` (`paymentId 1020`, `success:true`) → `Armar Mensaje de Éxito` → `Responder Éxito en Chatwoot` (conversación 440) → `Etiquetar Conversación: Pagado`. Los 14 nodos `success`, respuesta "Pago registrado exitosamente" enviada al cliente.

- **Fix envío de confirmaciones automáticas (2026-09-30):** el workflow procesaba y registraba los pagos (ejec 22817 Eduard `paymentId 1152`, 22822 Maribel `paymentId 1164`) pero las confirmaciones NO salían por WhatsApp: el inbox 5 de Chatwoot (`WhatsApp IMV`, `Channel::Api`) tenía `webhook_url="http://chatwoot_evolution_webhook:3001/chatwoot/webhook/imv_chatwoot2"` — apuntando a la instancia **desconectada** `imv_chatwoot2` (Chatwoot `enabled:false` desde la migración al 2026-08-06). El proxy docker `chatwoot_evolution_webhook` (imagen `chatwoot-evolution-webhook-webhook-middleware`, env `TARGET_BASE_URL=http://evolution_api:8080`, `EVO_API_KEY=<EVOLUTION_GLOBAL_KEY: ver .env del VPS>`, `PORT=3001`) reenvía tal cual el path, así que todo mensaje saliente moría con `🚨 Cannot read properties of undefined (reading 'onWhatsApp')` en la conversación (ejec 22819/22824/22825). **Fix:** `PUT /api/v1/accounts/1/inboxes/5` con `{"channel":{"webhook_url":"http://chatwoot_evolution_webhook:3001/chatwoot/webhook/imv_chatwoot3"}}` (tuvo que ir anidado bajo `channel`, sin `type` — mandar `type` da `ActiveModel::UnknownAttributeError`). Verificado: HTTP 200, `webhook_url` persistido y `imv_chatwoot3` `open` + Chatwoot `enabled:true` (token `<CHATWOOT_ACCESS_TOKEN: ver .env del VPS>` = el mismo del inbox 5). Lección: el puente Chatwoot→Evolution se configura por el `webhook_url` del **inbox** (Channel::Api), no en el proxy ni en la instancia; si el CRM y el WhatsApp real del cliente están "desincronizados" en respuestas automáticas, revisar ese campo primero.
- **Imagen vieja del proxy rompió TODO el envío Chatwoot→WhatsApp (2026-10-31):** el contenedor `chatwoot_evolution_webhook` corría una imagen construida el **2026-02-27** (`chatwoot-evolution-webhook-webhook-middleware`, file `/app/webhook-middleware.js` de 83 líneas) que **no tiene la ruta `/chatwoot/webhook/:instance`** — solo `/health` y `/chatwoot/set/:instance`. El fuente en disco (`/home/ubuntu/chatwoot-evolution-webhook/webhook-middleware.js`, 179 líneas, desde 2026-03-02) sí la tiene. Cuando el contenedor se recreó el 2026-10-26 (sesión de rotación de claves) quedó con la imagen vieja, así que Chatwoot recibió `404 Cannot POST /chatwoot/webhook/imv_chatwoot3` (Express de Node) en cada respuesta → `messages.status=3` + `content_attributes.external_error="404 Not Found"`. **Síntoma:** el workflow procesa, registra el pago en el CRM y compone el mensaje, pero el cliente nunca lo recibe (70 respuestas de agentes + 2 automáticas fallidas entre el 26 y el 30-oct; caso EDUARD DEPABLO ZAPATA cliente 61, pago 1254, conv 407). **Diagnóstico:** desde el contenedor de sidekiq comparar proxy vs directo — `docker exec chatwoot_sidekiq ruby -e "require 'net/http'; [\"http://chatwoot_evolution_webhook:3001/chatwoot/webhook/imv_chatwoot3\",\"http://evolution_api:8080/chatwoot/webhook/imv_chatwoot3\"].each{|u| r=Net::HTTP.post(URI(u),\"{}\",{\"Content-Type\"=>\"application/json\"}); puts \"#{u} => #{r.code}\"}"` (proxy 404 con HTML de Express vs Evolution 200 `{"message":"bot"}`). **Fix:** `cd /home/ubuntu/chatwoot-evolution-webhook && docker compose build && docker compose up -d` (el 404 se vuelve 200 y `messages.status` pasa a 0). **Gotcha del API de Chatwoot:** por el dominio público (`imvchatwoot.duckdns.org`) el header `api_access_token` es **descartado por openresty** (`underscores_in_headers off`) → 401 "You need to sign in"; hay que llamar desde dentro de la red (`http://chatwoot_app:3000`) y pasar el token como header desde Ruby/Node. Para crear un token temporal: `docker exec chatwoot_app bundle exec rails runner 'puts AccessToken.create!(owner_id: 1, owner_type: "User").token'` (borrarlo después).

## N8N Payment Reminders Workflow (Recordatorios Nativos)

- **Workflow ID:** `05QpPp2xmc1ASFtj` ("NetFlow CRM - Recordatorios Nativos - PDF", **activo**, **22 nodos**). Versión canónica v8. Scheduler `0 0 9 * * *` (`America/Bogota`); reactivado 2026-09-24 tras alinear la política de cobro (límite día 5).
- **Data source:** `GET /api/n8n/payment-reminders` with header `x-api-key`. Params usados en producción: `paymentStatus=pending&reminderMode=all&clientStatus=activo&incluirRetirados=false`. **`month`/`year` se calculan en el nodo `Determine Day Type` (desde 2026-09-24), que emite `reminderType`, `mes` y `year`:** en FIN_MES usa el **mes actual** (`$now.month - 1`), en el resto del ciclo el **mes anterior** (`($now.month + 10) % 12`); `year` = `$now.year` en FIN_MES, `$now.minus({months:1}).year` en el resto. `Get Reminders from CRM1`, `Check Pago en CRM` y `Descargar Cuenta de Cobro` leen `$('Determine Day Type').first().json.mes`/`.year`. En sep-2026 el ciclo consulta AGOSTO (mes anterior); 30-sep FIN_MES consultará SEPTIEMBRE.
- **Chain:** `Get Reminders from CRM1` → `Filter` → `Parametrización1` (Set) → `Loop Over Items1` (splitInBatches, batch 1) → `Pagos Adicionales` (Code) → `Descuentos` (Code) → `Generar Mensaje` (Code) → `Send WhatsApp1` → `Mark as Sent in CRM`.
- **CRITICAL — runOnceForEachItem Code nodes must `return` a plain object** (`{...$json, ...}`), NOT `[{json:...}]`. Wrapping in an array throws `A 'json' property isn't an object`.
- **CRITICAL — each Code node must propagate upstream data.** `Descuentos` must `return { ...$json, mnsj_dcto: mensaje }` (not just `{mnsj_dcto}`) or the downstream node loses `add`/`TOTAL`. `Generar Mensaje` rebuilds context via `const datos = { ...$('Parametrización1').item.json, ...$json }`.
- **Send WhatsApp1:** POST `https://imvevoapi.duckdns.org/message/sendText/imv_chatwoot3`, apikey `<EVOLUTION_TOKEN_imv_chatwoot3: ver .env>`; body `number = $('Get Reminders from CRM1').item.json['Celular 1']`, `text = {{ $json.message }}`.
- **mark-sent:** POST `/api/n8n/mark-sent` body `{clientId, installationId, month, year}` (creates a `Recordatorio WhatsApp` Interaction so reminders aren't re-sent within the month).
- **reset-reminders:** POST `/api/n8n/reset-reminders` body `{phone}` (one) or `{all: true}` (all this month) — deletes those Interactions.
- **Doc endpoint:** n8n node "Get Reminders" was patched via `updateNode` dot-path `parameters.queryParameters.parameters.{4,5}.value` (index 4 = clientStatus, 5 = incluirRetirados).
- **2026-08-06 deploy:** VPS backend was running an old `N8nIntegrationController.ts` (1026 lines, no `incluirRetirados`/`reminderMode`/`sentCountMap`, missing 3 endpoints). Updated by `scp` to `/tmp` + `docker cp` into `imv_crm-backend-1:/app/src/controllers/` + `npm run build` + `docker restart`. Verified: `incluirRetirados=false` → 88 (51 pagado + 37 pendiente); `incluirRetirados=true` → 97 (88 activo + 9 retirado).
- **Fix T1 — recordatorios indebidos por fallback `|| 'pendiente'` (2026-09-09):** clientes activos SIN pago del mes consultado eran inventados como 'pendiente' por `payment?.status || 'pendiente'` → recibían cobro falso. Caso real: CONSUELO LENIS (cliente 26, instalación id 26 reactivada el 4-sep-2026; `installationDate=2026-09-04`, `retirementDate=2026-01-30`, `serviceStatus=activo`): sin pago de AGOSTO 2026 → el fallback la marcaba morosa. Fix estructural: `payment?.status ?? null` (`N8nIntegrationController.ts` en `getPaymentReminders`) → `null` no entra en `paymentStatus=pending`. Aplica a CUALQUIER activo sin factura del mes consultado (reactivado/reintegrado a mitad de mes, nuevo, retirado con fecha vieja), no solo a CONSUELO.
- **check-payment-status (inyectado en el workflow 2026-09-08):** antes de cada `Send WhatsApp1`, un `GET /api/n8n/check-payment-status?clientId={id}&month={MES}&year={year}` revalida en vivo si el cliente sigue pendiente; si ya pagó, corta el envío del item. Nodo n8n "¿Sigue Pendiente?" decide la rama. `month` → `paymentMonth` (case-insensitive: el endpoint `.toLowerCase()`), `year` desde `Determine Day Type`.
- **Política de cobro alineada a "día 5" (2026-09-24):** fecha límite de pago = **5 de cada mes**; si el cliente no reporta pago hasta esa fecha se hace verificación y el servicio se corta la noche del **6** (~11pm). Cambios aplicados: (1) backend `getPaymentReminders` `FECHA_LIMITE` "10 de X" → **"5 de X"** (`N8nIntegrationController.ts`, rama normal y retirados); los comentarios de `MonthlyBillingController.ts` (líneas 117/629) que decían "día 10" eran stale — el código ya usaba `CUTOFF_DAY=5` (`dueDate = 5 del mes siguiente`, y el PDF de cuenta de cobro también); (2) workflow `Determine Day Type`: `ULTIMO_DIA` 7→**5** y `SUSPENDIDO` 8→**6** (la Sticky Note ya documentaba 5/6); (3) FIN_MES ahora anuncia el **mes actual** (antes consultaba el mes anterior → el 30-sep habría hecho GET de AGOSTO = 0 clientes y no se enviaba nada). Bug latente corregido en el camino: `Check Pago en CRM` y `Descargar Cuenta de Cobro` usaban `year = $now.year`; en enero los reenvíos de DICIEMBRE del año anterior habrían consultado año 2027 → `pending=false` → **ningún envío**. Ahora ambos leen `.year` de `Determine Day Type`. Verificado en vivo: AGOSTO 2026 = **0 pendientes** (los 8 vencidos de sep ya pagaron), SEPTIEMBRE 2026 = **77 pendientes** → el FIN_MES del 30-sep avisará a 77 clientes con límite "5 de OCTUBRE". **Workflow reactivado 2026-09-24** (estaba `inactive`; su única ejecución previa 21608 de 10-sep no envió nada por no ser día válido). Próximos envíos: 27-sep REENVIO (AGOSTO, 0), 30-sep FIN_MES (SEPTIEMBRE, 77), 05-oct ULTIMO_DIA, 06-oct SUSPENDIDO. Reenvíos de suspendidos solo días **9, 12, 15** del mes (2026-09-24, quitados 18/21/24/27/30).
- **Captura LID → número real (2026-09-09, cron `/home/ubuntu/lid-sync/lid_sync.sh` cada 30 min):** cuando WhatsApp asigna identifiers `@lid` (ej. `221092148965455@lid` = Tatavo, wrongly `+221092148965455` en Chatwoot), Evolution guarda el número real en `Message.key->>'remoteJidAlt'` (ej. `221092148965455@lid` → `573106434122@s.whatsapp.net`). En Chatwoot el contacto queda con `identifier = <lid>@lid` y `phone_number = +<lid>` (falso) → n8n no encontraba al cliente → comprobante perdido. El script extrae los pares `DISTINCT key->>'remoteJid' / key->>'remoteJidAlt'` de BD Evolution (tabla `Message`, filtro `key->>'fromMe'='false'` y no protocolMessage), y en `chatwoot_postgres` hace `UPDATE contacts SET phone_number='+'+split_part(real,'@',1), additional_attributes=coalesce(c.additional_attributes,'{}')||jsonb_build_object('evo_real_number','+...')` solo donde `phone_number IS NULL` o `= '+'||lid_digits`. Resultado inicial: **24 contactos corregidos** (solo los que Evolution ya había resuelto). El webhook de Chatwoot a n8n lee `meta.sender.phone_number` del contacto → tras el sync, `Extraer Datos del Mensaje` recibe el número real. Fuentes SQL: `/home/ubuntu/lid-sync/evo_pairs.sql` (query a Evolution) y el UPDATE inline del script; log en `/home/ubuntu/lid-sync/lid_sync.log`. No aplicar si `phone_number` ya es real (manual) por idempotencia. Los LID sin `remoteJidAlt` jamás se resuelven (nada que capturar). **Ampliación 2026-10-30:** el `UPDATE` solo matcheaba `c.identifier = m.lid` (formato `<lid>@lid`), así que los contactos que Evolution creó con identifier `<lid>@s.whatsapp.net` (mismo LID, sufijo distinto — caso JOHN JAIRO OROZCO, cliente 49: teléfono `+98084252028937` en vez de `+573113908087`) nunca se corregían. Ahora el `WHERE` es `(c.identifier = m.lid OR c.identifier = replace(m.lid,'@lid','@s.whatsapp.net'))`; la primera corrida corrigió **90 contactos** (backup `lid_sync.sh.bak-20261030`). **Segunda ampliación 2026-10-30:** quedaban 8 con teléfono LID y `identifier @s.whatsapp.net`; 3 de ellos SÍ tenían par en Evolution pero solo en mensajes **salientes** (`key->>'fromMe' = 'true'`), que `evo_pairs.sql` descartaba con `AND key->>'fromMe' = 'false'`. Se quitó ese filtro (el mapeo `remoteJid→remoteJidAlt` es el mismo en ambos sentidos; backup `evo_pairs.sql.bak-20261030`) → corrida `UPDATE 7` (los 3 + 4 `@lid` extra) y **quedan 5 sin par en Evolution**: contacts 1260, 2200, 2202, 3152, 3228 (nada que capturar; se corrigen a mano o cuando WhatsApp resuelva el LID). El `SELECT count(*) AS updated` del script es una constante (`FROM (SELECT 1) x`) — no refleja las filas tocadas: leer el `UPDATE N` de psql.

## Agente IA de WhatsApp (Chatwoot → n8n → OpenAI, 2026-10-31)

- **Workflow activo:** `IMV Internet - Agente IA Chatwoot` (`cYF9wbKf9H740qqB`, **12 nodos**, webhook `POST /webhook/chatwoot-ai-agent`, `responseMode: "responseNode"`).
- **Base de conocimiento en vivo:** `backend/src/config/agent_config.json` (servida en `GET http://149.130.162.188:8095/api/public/agent-config`, montada por bind-mount desde `/home/ubuntu/imv_crm/backend/src/config/agent_config.json`). Análisis del histórico real en `.opencode/whatsapp-preguntas-frecuentes.md`.
- **Candado y filtros en `Parsear Mensaje`:** (1) solo responde a `ALLOWED_TEST_PHONES = ['573006143054']` (cliente 73 PRUEBAS); cualquier otro número devuelve `skip: true` → `Respuesta OK (ignorar)` (`200 OK`) sin colgar el webhook; (2) ignora todo mensaje con `attachments.length > 0` para no competir con `H2YRscVbeB19GaQ6` (comprobantes de pago); (3) deduplica por `messageId` (1h TTL) y filtra confirmaciones cortas y bots externos.
- **Estado de red (`estado_red.actual` en `agent_config.json`):** `normal` | `fallo_red` | `dano_grande` | `falla_energia` | `mantenimiento`. Si no está en `normal`, el prompt instruye responder con la plantilla exacta de esa incidencia.
- **Regla de silencio (`[SILENCIO]`):** cuando la consulta trata sobre reclamos de factura/saldo, suspensiones, retiros, soporte de módem avanzado o cualquier tema fuera del prompt, el modelo devuelve `[SILENCIO]` y el nodo `¿Enviar Respuesta?` corta el envío en Chatwoot para que atienda un humano.

## Cuenta de Cobro Manual (PDF desde el módulo de facturación, 2026-09-24)

- **Endpoint:** `GET /api/monthly-billing/payment-statement?clientId={id}&month={MES}&year={year}` — reutiliza `PaymentStatementController.getPaymentStatement` (antes solo disponible en `/api/n8n/payment-statement` con `x-api-key`). Protegido con `authMiddleware` (JWT) + `requirePermission(PERMISSIONS.BILLING.VIEW)`. Ruta declarada **ANTES** de `GET /:id` en `routes/monthly-billing.ts` (debe preceder a la captura del parámetro `:id`). `month` es opcional (default mes actual) y se normaliza a MAYÚSCULAS; `format=json` devuelve resumen `{accountNumber, consecutive, ...}`.
- **Frontend:** botón `PictureAsPdf` por fila en `MonthlyBilling.tsx` (tabla y cards móviles) llama `MonthlyBillingService.getPaymentStatementPdf(clientId, paymentMonth, paymentYear)` (axios `responseType:'blob'`) y descarga `CuentaCobro-{clientId}-{mes}-{año}.pdf`. Si el backend responde un JSON de error (cliente sin instalaciones activas) el blob se interpreta como texto y muestra Snackbar.
- **Verificado 2026-09-24 en producción:** `GET /api/monthly-billing/payment-statement` sin token → `401` (ruta montada y autenticada); `GET /api/n8n/payment-statement?clientId=73&month=JULIO&year=2026&format=json` con `x-api-key` → `{"accountNumber":"73-0014-2026","consecutive":14,...}`.

## Arrastre de Saldo Anterior entre Facturas Mensuales (2026-10-15)

- **Motivo:** los cobros mensuales impagos que no alcanzaron a ser notificados (o simplemente quedaron vencidos) se **arrastran a la factura del mes siguiente** para que la deuda no se pierda. Caso origen: clientes 128 ORLANDO PRADA, 129 JULIAN CALDERON y 133 DORIS TRUJILLO (septiembre 2026 `vencido`, sin recordatorio por el bug de `check-payment-status`).
- **Esquema:** `payments.previousDebtAmount` (DECIMAL 10,2, default 0) + `payments.previousDebtPayments` (VARCHAR 500, CSV de IDs de las facturas absorbidas). Migración `20261015120000-AddPreviousDebtToPayments.ts`.
- **Generación:** `MonthlyBillingController.generateMonthlyBilling` suma los cobros `monthly` impagos de meses **anteriores** (`status` ≠ pagado/anulado) al `amount` de la factura nueva y los registra en `previousDebtPayments`. **Excluye** las facturas ya absorbidas por otra (para no duplicar el cobro) y la propia factura del mes. Nota en `notes`: `| Incluye saldo anterior de septiembre 2026 ($75.833)`.
- **Solo aplica a clientes facturables** (con instalación `activo`), así que suspendidos/retirados no se ven afectados aunque tengan deuda vieja.
- **No cobrar dos veces** (`backend/src/utils/paymentCarryOver.ts`):
  - `absorbPreviousDebtPayments` — al pagar la factura nueva, marca las viejas absorbidas como `pagado` con nota `Absorbida en la factura de octubre 2026`.
  - `syncCarryOverAfterPayment` — si la factura **vieja** se paga por separado (p. ej. el flujo de WhatsApp siempre mata la más antigua), **reajusta** el `previousDebtAmount`/`amount` de las facturas nuevas que la absorbían.
  - Ambos se invocan en `MonthlyBillingController.registerPayment`, `bulkMarkPaid`, `updatePaymentStatus` y `N8nIntegrationController.registerPayment`.
- **Cartera Acumulada** (`viewMode=cumulative`): excluye con `payment.id NOT IN (...)` las facturas ya absorbidas para no duplicar el saldo en el total.
- **Cuenta de cobro (PDF):** `PaymentStatementController` agrega la fila `Saldo anterior (meses vencidos)` y la incluye en `adicionales`/`total`.
- **Recordatorio n8n (`05QpPp2xmc1ASFtj`):** el payload de `getPaymentReminders` expone `SALDO_ANTERIOR`; los nodos `Pagos Adicionales` y `Generar Mensaje` lo suman al `total` y muestran `🔸 Saldo anterior (meses vencidos)`.
- **UI:** `MonthlyBilling.tsx` muestra `+ saldo anterior` bajo el monto y la fila `Saldo Anterior (vencido)` en el detalle.

## Netflix Profiles Module (Cuentas Netflix)

- **Tablas:** `netflix_accounts` / `netflix_slots`. Cada slot apunta a `clientId` + `additionalServiceId` (servicio `Netflix` en `additional_services`, cargo único de 15.000 para los "adicionales").
- **`payment_method`** en `netflix_accounts` (NU, Nequi, Rappi, BBVA, Littio) — fuente: Excel control `PLANES NETFLIX.xlsx`.
- **NO hay UNIQUE (accountId, pin)** (migración `...20260910180000` lo quitó): en `imv.tvbox2` hay dos perfiles con PIN 3650 reales (SandraP y Marlene). El control de PIN duplicado se hace a nivel de controller.
- **Import (2026-09-10):** `backend/src/scripts/import-netflix.ts` + `backend/src/scripts/netflix-excel-import-data.json` → `npm run seed:netflix`. Idempotente. Genera PINs random para códigos `XXXX`/`LIBRE` (ANDRES y "Dihana casa 12 FCR4" en la cuenta `zandres`). Resultado: **8 cuentas, 39 perfiles, 25 vinculados a cliente**.
- **Clientes con 2 perfiles (pagan 1 adicional):** César A. (50) = `CesarA`+`Marlene`; Carlos R. (53) = `CarlosR`+`yuleyr` → mismo `clientId`, el adicional de 15.000 queda como cargo único.
- **Sin cliente en Excel (solo alias de perfil):** JuanD, ZORAIDA, LUIS ERNESTO BOHÓRQUEZ, Marcela_O, Maribel_C (cand. 83), Luz_A2, KENNY G SERRANO, ANDRES, Dihana, DIANA M. HURTADO, MariaCamila_M (cand. 22), Fransury_R, JOSÉ FABIÁN VALENCIA. `IMV` (pin 7055 en tvbox7) = perfil **libre** real.
- **Stale adicionales que NO están en el Excel** (NO borrar): Nirzon (37), Cristian Arley (40), Cindy (56), Estefany Reina (70) — no tienen slot.

## OLT (C-Data / cgi-bin HTTP API)

**OltService** (`backend/src/services/OltService.ts`) communicates via HTTP REST, **not** SSH.

### OLT Hardware
- **Brand:** Shenzhen C-Data Technology (C-Data)
- **IP:** `192.168.100.1` (internal), reachable via NAT `192.168.1.94:8080`
- **SSH:** Not available (port 22 closed — ECONNREFUSED)
- **Web/API:** Port 8080 (NAT from MikroTik `192.168.1.94:8080 → 192.168.100.1:80`)

### API Base URL
```
http://{OLT_HOST}:{OLT_WEB_PORT}/cgi-bin/h.cgi?module={module}
```

### Auth Flow
1. **Login:** `POST ...?module=sys_login` with JSON body `{"Usrname":"admin","Password":"<MD5(plaintext)>"}`
   - Response: `{"code":0, "data":{"token":"..."}}`
   - El case del MD5 **da igual**: minúscula y mayúscula devuelven `code:0` (verificado 2026-10-27). `code:13` = contraseña incorrecta; `code:2` = token expirado.
   - Si algún doc menciona `IMV*2025*` como clave de la OLT, está **obsoleto** (devuelve `code:13`): la vigente sale de `backend/.env` (`OLT_PASSWORD`).
2. **Token:** Sent in **header** `token` (NOT `Authorization`, NOT cookie)
3. **Re-auth:** If API returns `code: 2`, token expired — clear cached token and retry

### Key API Modules
| Module | Method | Params | Description |
|--------|--------|--------|-------------|
| `sys_login` | POST | `{Usrname, Password}` | Auth, returns token |
| `onu_list_get` | GET | — | All ONUs, fields: `PonId`, `OnuId`, `RunningState`, `OnuDesc`, `PonSn`, `ControlFlag`, `ConfigState` |
| `onu_reboot` | POST | `{PonId, OnuId}` | Reboot ONU |
| `onu_deactive` | POST | `{PonId, OnuId, ControlFlag}` | Enable (1) / disable (0) ONU — the only toggle |
| `onu_wifi_config_get` / `onu_wifi_config_post` | GET / POST | ver sección WiFi | SSID/clave por OMCI (⚠ no aplica en la ONU) |
| `onu_manual_add` | POST | full row (profile, serial, …) | Add a **new** ONU only — partial payload `{PonId, OnuId, Action:'activate'}` returns `code:3 "The parameter is invalid."` |
| `sys_cfg_operate` | GET | — | Generate config backup → returns `{CfgFile, TarFile}` |
| `sys_cfg_file_check` | GET | `{Filename}` | Validate config file before restore |
| `sys_config_save` | POST | — | Save running config to flash |
| `sys_reset_system` | POST | — | Factory reset (destructive) |

### OLT Backup (Config) — Two Steps
1. **Generate:** `GET /cgi-bin/h.cgi?module=sys_cfg_operate` with `token` header → JSON with `CfgFile` (`.cfg`, plain text) and `TarFile` (`.tar.gz`, full bundle).
2. **Download:** `GET http://{OLT_HOST}:{OLT_WEB_PORT}/{filename}` — files are served from the **web-server root, no auth** (the Vue UI does `window.open('/' + filename)`). Filenames change each call; parse them from the response first.

Restore: `POST /cgi-bin/h.cgi?UploadType=saved_config&filename={name}` (multipart field `file`) then `GET sys_cfg_file_check`. Firmware: `POST ?module=sys_firmware_upload&UploadType=olt_upgrade`. Discovered from UI bundles `/js/app.58000bb1.js` + `/js/device.1b7c9b33.js`; there is no documented `backup_*` module (all probes return `{}`).

### Key ONU Fields (from `onu_list_get`)
- `RunningState`: **1** = Online, **0** = Offline
- `PonSn`: ONU serial number (used to match with `installation.onuSerialNumber`)
- `OnuDesc`: Client/description name
- `PonId`: PON port (e.g. `"0/0/1"`)  
- `OnuId`: ONU index within PON port (e.g. `1-38`)
- `ControlFlag`: 1 = enabled
- `ConfigState`: 4 = configured; 3 = registrada pero sin WAN/IPHost propios (`onu_wan_remote_get` → `{}`, sin IP)

### OltService Architecture
- **No SSH** — the old `ssh2`-based connection pool was replaced with `fetch()` calls
- Token caching: **static/shared across all instances**, cached for 10 min, auto-refresh on `code: 2`, single-flight login (concurrent calls share one `sys_login`)
- ONU list caching: **static cache with 30s TTL + single-flight** (`onuListPromise`) — N concurrent `getAllOnus()` = 1 HTTP call to the OLT. Mutations (reboot/activate/deactivate) call `OltService.invalidateOnuListCache()`
- Search priority: by `onuSerialNumber` first (case-insensitive match on `PonSn`), fallback to `ponId` + `onuId`
- Instantiate per request: `new OltService()` (still stateless in practice — token/cache live in statics)

### Env Vars
```
OLT_HOST=192.168.1.94
OLT_PORT=22          # legacy SSH port (unused)
OLT_WEB_PORT=8080    # HTTP port for cgi-bin API
OLT_USER=admin
OLT_PASSWORD=<ver backend/.env>
```
- `OLT_PASSWORD` y `MIKROTIK_PASSWORD` son **distintas**; usar la de la OLT en SSH al router da `Access denied`.

### OLT Scheduler
- **File:** `backend/src/services/OltSchedulerService.ts`
- **Cron:** `*/5 * * * *` (every 5 min) — was `* * * * *` (every minute)
- **Purpose:** Processes scheduled disconnections (`oltDisconnectScheduled=true` + `retirementDate` reached)
- **NOT** for ONU status polling — that's done on-demand by frontend

### ONU Enable/Disable — UI-Discovered Toggle (2026-09-10)
- The Vue UI toggles an ONU via `module=onu_deactive` with body `{PonId, OnuId, ControlFlag}`: **`1` = enable, `0` = disable** (handler `setOnuDeactive` in chunk `/js/onu-list.e3cbc53d.js`). This is the **only** path to re-enable a `ControlFlag=0` ONU.
- `onu_manual_add` is **only** for adding a brand-new ONU; calling it with a partial payload (e.g. `{PonId, OnuId, Action:'activate'}`) returns `code:3 "The parameter is invalid."`. Do NOT use it to reactivate.
- `OltService.activateOnu` now sends `onu_deactive {PonId, OnuId, ControlFlag:1}`; `deactivateOnu` sends `ControlFlag:0`. Real fix verified 2026-09-10: ONU `DF51A6B78F39` (client 91, inst #86, `0/0/2/33`) went from `ControlFlag=0 / Run=0 / Cfg=1` → `ControlFlag=1 / Run=1 (online) / Cfg=4` right after the call.

### WiFi por OMCI (`onu_wifi_config_get` / `onu_wifi_config_post`) — escribe en la OLT, NO en la ONU (2026-10-27)
- Módulos: `GET onu_wifi_config_get?PonId=0/0/10&OnuId=1` y `POST onu_wifi_config_post` con `{PonId, OnuId, Concern, BandSteering, Config:[...]}`.
- `Concern`: **0** = la OLT no gestiona el WiFi de esa ONU (devuelve `Config:[]`); **1** = la OLT manda por OMCI. `BandSteering` 0/1.
- Campos de una entrada de `Config`: `Mode` (1 = 2.4G, 2 = 5G, 3 = DualBand), `Switch`, `Ssid`, `Authentication` (0 OPEN, 2 WPA-PSK, 3 WPA2-PSK, 4 WPA/WPA2-PSK), `Password` (8-63 chars), `SsidBcast`, `AdvancedCfg`, y `WorkMode/Region/BandWidth/Channel/Power/Sgi/Isolation/Wmm` en **255** para "auto".
- **Realidad medida (2026-10-27/28, ONU PRUEBAS `0/0/10:1`):** se probaron las tres variantes con la ONU al lado del usuario y **la radio nunca cambió** (la clave/SSID viejos siguieron): (a) `Concern:1, BandSteering:1` + 1 entrada `Mode:3`; (b) `Concern:1, BandSteering:0` + 2 entradas `Mode:1/2` (payload exacto de la UI: campos no fijados en 255); (c) lo mismo tras mapear los puertos WiFi (`onu_wifi_native_vlan_set {Operate:1, Wifi:1|2, NativeVlan:100}`) y **reiniciar** la ONU. En los 3 casos `code:0` y el GET confirma lo guardado. PRUEBAS quedó restaurada (`Concern:0`, puertos WiFi borrados, `Run:1 Cfg:3`).
- **Hipótesis viva (no probada):** PRUEBAS es una de las 3 únicas ONU en `ConfigState:3` (creada con `mult-srv-profile`, sin `ont ont-port`/WAN propios, `onu_wan_remote_get` = `{}`), mientras que 94 de 97 están en `ConfigState:4` con WAN real. El OMCI de WLAN podría aplicar solo en las gestionadas. Para cerrar el tema hay que repetir la prueba en una `ConfigState:4` (`Type:2`), idealmente la casa del admin `0/0/3:3`.
- **`ConfigState` NO es escribible (2026-10-28):** es el estado OMCI que **reporta la ONU**, no un campo de la OLT. Se intentó forzarlo con `onu_bind_profile_modify_batch` (`Type:1` + `line-profile_0`/`srv-profile_0`/`wan-profile_1`) → `{"SuccessNum":1}`, los perfiles quedaron aplicados en `onu_info_detail` pero `ConfigState` siguió en **3** durante 96s, y `onu_wan_remote_get` siguió `{}`. Revertido a `Type:0` + `default-mult-srv-profile`. También `tr069-profile_1` no cambia el estado. No perder tiempo intentando "arreglar" el `Cfg`.
- **TR-069 medido y descartado también (2026-10-28):** el parque es homogéneo (**102 ONU: 94× `WK-3802AW`, 4× `WK-3802AWC`, 1× `GPT-2841GX2X2`**, todas `OnuType:0`; `ConfigState` 4=90, 3=3, 1=9) y todas piden DHCP con `class-id dslforum.org` (cliente TR-069 estándar), así que se probaron las dos vías de aprovisionamiento de ACS **con un listener CWMP real escuchando en el VPS (`:7547`)**: (1) `onu_tr069_config_set {ACSServer:"http://149.130.162.188:7547"}` + reboot → la OLT guarda el valor y lo devuelve, **la ONU nunca manda `Inform`**; (2) option 43 DHCP estilo Huawei/TR-069 Annex F (`0x011C` + URL) en `dhcp1` (RouterOS 7.23: `/ip/dhcp-server/option` + `option sets` + `set dhcp1 dhcp-option-set=`) + reboot → la lease sí se renovó con la option (`last-seen` 3m) y **tampoco hubo `Inform` ni una sola conexión saliente al puerto 7547**. Ambas revertidas (option set borrado, `ACSServer:""`, listener apagado). Conclusión: el cliente CWMP de esta ONU no corre o está deshabilitado en firmware, no es un problema de URL. `onu_tr069_config_get` con `Unconcern:true` (como `0/0/2:31`, ACS `http://imvtr069.duckdns.org:7547`) = valores leídos del equipo, no empujados.
- **La ONU hace NAT** (es HGU, no bridge puro): todo el tráfico de los equipos del cliente sale con la IP del `lease` de la ONU (p. ej. `192.168.10.163` = MAC `80:F7:A6:B7:B4:BB`), por eso su portal solo se alcanza desde la LAN del cliente y el `:80` de esa IP está filtrado desde el router. Efecto colateral: el PCQ de `QoS-Clientes` no reparte por cliente detrás de una ONU.
- **Portal de la ONU:** `http://192.168.101.1`, usuario/clave `admin`/`admin` (mismo en todo el parque). Solo responde desde la LAN del cliente — el portal **no** está expuesto en la IP de gestión del `lease`. Como no hay canal remoto (OMCI y TR-069 muertos), la vía soportada hoy es guiada: `WifiHelpDialog.tsx` (botón WiFi junto a "Reiniciar ONU" en `ClientDetail.tsx`) con los pasos para que el cliente cambie SSID/clave por su cuenta.
- **No construir** UI/endpoint de "cambiar WiFi" sobre estos módulos hasta tener un caso exitoso: hoy están descartados OMCI (sin aplicar) y TR-069 (el ONU no informa al ACS, medido).
- También descartado: reescribir el firmware de la ONU (el repo `morluto/rea` es un MCP de ingeniería inversa, no una UI) — riesgo de brick y de romper el OMCI con la C-Data. El único canal de control es la OLT.

### Descubrir módulos cgi-bin nuevos (bundles Vue de la OLT)
La UI es Vue con webpack; ahí está el contrato exacto de cada endpoint (no hay documentación oficial).
- `GET /js/app.58000bb1.js` → buscar el método (`getOnuWifiConfig`) y leer el wrapper: `r.<metodo>=e=>u("modulo")` es **POST**, `s("modulo")` es **GET**. El mapa id→chunk está en `n.u=function(e){...}` (`onu-config.2c44b8d3`, `onu-detail.7dfbc4a6`, `onu-list.e3cbc53d`, `device.1b7c9b33`, `onu-optical-power.f04f522b`…).
- Para el payload exacto, abrir el chunk del formulario correspondiente.
- `mac_address_get` (MACs aprendidas por ONU) exige `PortIndex` **numérico** (`1310730` = `gpon 0/0/10`, patrón `1310720 + puerto`) además de `OnuId`; solo con `PonId` devuelve `MacArray:[]`.
- `onu_wan_remote_get` tarda **~4.2s por ONU** y devuelve `{}` en ONUs creadas con `mult-srv-profile` (sin `ont ont-port`/`wan-profile` propios). Nunca paralelizar.

### Diagnóstico de planta por API (2026-11-19)
Cómo ver el estado real del acceso sin la UI, desde el PC del admin (`http://192.168.1.94:8080/cgi-bin/h.cgi`, login `POST sys_login` con MD5 **en MAYÚSCULAS** del `OLT_PASSWORD`; en PowerShell hay que desactivar `Expect100Continue` o lighttpd responde 417). La respuesta paginada trae la lista en **`data.list`** (no `OnuList`) y `PageTotal` es el **total de ONUs**, no el de páginas.
- `sys_dev_info` → `Uptime` está en **milisegundos**: 201000 = 3m21s de encendido. Sirve para detectar reinicios del plano de control (si `Uptime` es de minutos, la OLT se reinició: eso tira a TODOS los clientes y explica picos de "intermitencia").
- `sys_onu_brief` → `{Total, Register, Online, Active, OnuAlarm}` en una sola llamada.
- `ont_optical_list_get` (GET, sin params) → óptica de **todas** las ONU online en una llamada: `RxPower` (bajada, sano ≥ -25) y `OltRxPower` (subida vista por la OLT, sano ≥ -27). **`-40` = sin lectura**, no es una medida. Medido 2026-11-19: 31/100 ONU con `OltRxPower` ≤ -30 y 8 en -40, mientras la bajada está sana (-16…-23) → sospecha de láseres flojos/conectores sucios **del lado ONU**, no del splitter.
- `sys_dev_alarm` (paginado, `PageNumber`/`PageSize`) → el log de alarmas **se borra en cada arranque**, así que su marca de tiempo más vieja = instante del último reinicio. En un arranque aparecen ~100 "ONT online" + "PON X Sfp plugged" ×15 + "Pon drv connection succeeded".
- `port_statistics_get?PortIndex=1310720+N` → contadores por PON (RX/TX octets, `Errors`, `Discards`, `Utilization`); todos en 0 el 2026-11-19 → la fibra/splitters están limpios.
- `rogue_switch_get` / `rogue_table_get` → detección de ONU rogue (`AutoCheck=1` en todas menos `0/0/15`).
- **Ping a `192.168.10.x` NO sirve para medir pérdida por cliente:** las ONU (HGU) no responden ICMP desde la WAN; solo contestan las ONU propias (MAC `48:35:2E:…`). 98/100 IPs dieron "sin respuesta" con 0% de pérdida real.
- **Serial duplicado (2026-11-19):** `DF51A6B7AE1D` (JOSÉ WILMER DÍAZ) existe a la vez en `0/0/1:18` y `0/0/15:17`, ambas offline y ambas con `EquipId`/`VendorId` vacíos → entrada fantasma creada por el aprovisionamiento del CRM, no una ONU rogue. Si aparece un duplicado con ambas **online**, ahí sí hay SN clonado y hay que quedarse con una.

### OLT Anti-Flooding Protections (2026-08-19, blindaje total 2026-08-30)
The C-Data lighttpd hangs permanently under concurrent request bursts (accepts TCP, never answers HTTP; ping/ARP OK, data plane GPON unaffected — clients keep service; only fix is physical power-cycle, no SSH/API to revive it). **Root cause:** backend instantiated `new OltService()` per request, each doing its own `sys_login` + full `onu_list_get` download (~90 ONUs), and frontend `InstallationsList.tsx` fanned those out with `Promise.all` per installation. It re-hung again on 2026-08-27 even with the three original mitigations, so a hard whitelist was added:
1. **OltService static cache + single-flight** (deployed commit `3008b0b`) — the CRM can no longer flood the OLT regardless of open tabs/users.
2. **OltHealthMonitorService** distinguishes `OFFLINE` (no TCP → power/link cut) from `WEB_HUNG` (TCP OK, HTTP dead → web hung, clients unaffected, needs physical reboot) and sends different WhatsApp alerts for each.
3. **MikroTik whitelist (2026-08-30, ampliada 2026-10-14/15):** address-list `olt-web-allowed` = `10.100.0.1` (backend VPS via WG) + `192.168.1.70` (PC admin) + `192.168.1.0/24` (red de gestión, +14-oct) + `192.168.10.84` (ONU de la casa del admin, +15-oct). Forward chain: rule 0 `accept ... dst-address=192.168.100.1 src-address-list=olt-web-allowed tcp/80`, rule 1 `drop ... dst-address=192.168.100.1 src-address-list=!olt-web-allowed tcp/80`. Any other source (LAN clients, WAN, other WG peers) is dropped BEFORE the generic LAN accepts. The old `connection-limit=8,32` rule was removed as insufficient (OLT re-hung on 08-27).
   - **Acceso desde una ONU cliente (2026-10-15):** el dst-nat (`192.168.1.94:8080` / `192.168.10.1:8080` → `192.168.100.1:80`, reglas NAT 3/5/7) ocurre en el chain `dstnat` **antes** del `forward`, así que la regla 1 ve la IP **WAN de la ONU** (`192.168.10.x`), no la del dispositivo. Un equipo detrás de la ONU (aunque use MAC randomizada) **nunca aparece** en leases DHCP / ARP / bridge-host del MikroTik — solo se ve la MAC de la ONU (la del admin: `48:35:2E:18:34:7A`). Diagnóstico: `set rule1 log=yes log-prefix="OLTBLOCK:"` → `/log print where message~"OLTBLOCK"` revela el src real → agregarlo a `olt-web-allowed` → `set rule1 log=no`. La lease de la ONU del admin se dejó **estática** (`48:35:2E:18:34:7A` → `192.168.10.84`, comentario "ONU casa admin (fija)") para que el permiso no dependa de la renovación DHCP. No meter `192.168.10.0/24` completo: expondría el web de la OLT a todos los clientes.
4. **OltBackupService** (`backend/src/services/OltBackupService.ts`, deployed 2026-08-30): cron `0 3 * * *` → `sys_cfg_operate` → download `.cfg` to `backups/olt/` (or `OLT_BACKUP_DIR`) in the backend container, purges files older than 7 days. Skips gracefully when OLT is hung (logs error only).

### CRITICAL — El CGI de la OLT trunca respuestas > ~40KB → paginar `onu_list_get` (2026-10-15)
- **Síntoma:** el CRM "no conecta a la OLT" y **no reactiva servicios tras el pago**. El login funcionaba, `/health-check` decía `online`, pero `onu_list_get` **fallaba con JSON inválido**: el CGI (lighttpd/1.4.42) devuelve HTTP 200 con `content-length` correcto pero **corta el body a exactamente 40961 bytes (40KB+1)** en mitad del array. Con 97 ONUs el listado completo pesa ~43KB → `JSON.parse` revienta ("Unexpected token ... in JSON at position 40909"). **No es un cuelgue del web** (el login y `onu_deactive` responden OK) — es un **límite de buffer de salida del CGI**.
- **Fix permanente:** `OltService.fetchAllOnus()` **pagina** con `GET ...?module=onu_list_get&PageNumber=N&PageSize=20`. La paginación es **1-based**: `PageNumber=0` = "todas" → truncado (por eso antes fallaba siempre). Con `PageSize=20` cada página pesa ~8.6KB (margen amplio) y se recorren secuencialmente hasta `PageTotal` (97 → 5 páginas: 20/20/20/20/17). **Nunca pedir el listado completo.**
- **Blindaje adicional:** `restoreServiceForClient` (`OltStatusSyncService.ts`) envuelve `getOnuBySerial` en try/catch → si la búsqueda por serial falla, hace **fallback a `ponId`/`onuId` de la BD** y **sí reactiva** (antes el error abortaba la reactivación). `login`, `apiGet`, `apiPost` ahora hacen `JSON.parse` con try/catch y **reintentos con backoff exponencial** (3 intentos, 1/2/4s); `oltHealthCheck.checkOltHealth` valida además una lectura real paginada (`PageSize=1`), no solo el login. `OltHealthMonitorService` ya NO duplica la función: importa `checkOltHealth`/`OltStatus` de `oltHealthCheck.ts`.
- **Verificado 2026-10-15:** `getAllOnus()` = 97 ONUs en 471ms (89 online/8 offline reales); `DF51A6B79D19` (KENNY GINETH) y `DF51A6B7B435` (BERNARDO) → `Online`. Reactivadas por el fallback: clientes 21, 26, 29, 44, 73, 85. Correctamente bloqueadas por deuda vencida: 5, 12, 56, 63, 106, 118. Quedan `suspendido` solo morosos reales + 3 con serial ficticio (`123456789899`, `0923456789879`, `MO7373866666`) que no existen en la OLT.
- **Lección:** si algo "no conecta a la OLT" pero el login responde, medir el tamaño de la respuesta. Un `content-length` de 40961 en `onu_list_get` = truncamiento del CGI, NO cuelgue del web.

**Golden rule:** NEVER add code paths that fan out parallel requests to the OLT — everything must go through the OltService static cache. To grant web access to another admin/device, add its IP to `olt-web-allowed` on the MikroTik.

## MikroTik QoS (Client Speed Limits)

- **Simple Queue:** `QoS-Clientes`, target `192.168.10.0/24`, `max-limit=900M/900M`, `queue=pcq-upload/pcq-download` (PCQ = fair-share per client IP).
- **Aug 2026 incident:** all clients saw ~14.4/14.5 Mbps symmetric. Cause: PCQ queue types had `pcq-rate=15M` (per-client cap). Fixed by raising `pcq-rate` to `900M` on both `pcq-download` and `pcq-upload` types so PCQ only divides the 900M total among active clients.
- **Lesson:** per-client speed limits on the MikroTik live in `/queue type` `pcq-rate` (NOT the simple queue max-limit). If clients are capped at an unexpected value, check `pcq-rate` first.
- Config backups on the router: `nexum-ok-qos-0806-0912.backup` (current, pcq-rate=900M), `nexum-antes-qos-0806-0900.backup` (pre-fix state). Old refs: `nexum-restaurado-ago06-2026.backup`, `nexum-backup-ago05-2026.backup`.

## Balanceo PCC Dos Planes Claro + Movistar Respaldo (OPERATIVO 2026-08-13, FAILOVER AUTOMÁTICO 2026-08-17)

> Detalles completos en `mikrotik/mikrotik/plan_balanceo_claro.md` (sección «EJECUTADO»). Sesión 2026-08-17 (incidente CLARO_1 + fix failover + rename interfaz + lecciones sintaxis) en `mikrotik/mikrotik/FIX_FAILOVER_WAN_2026-08-17.md` e `INCIDENTE_CLARO1_2026-08-17.md`.

- **Acceso router:** CCR2116-12G-4S+, RouterOS 7.23.2, `admin@192.168.1.94`, clave `MIKROTIK_PASSWORD` (ver `backend/.env`; **no** es la de la OLT). plink: `C:\Program Files\PuTTY\plink.exe`. Patrón: `& '...plink.exe' -batch -hostkey 'ssh-rsa 2048 SHA256:xHR9VAY1bfITBTvkucySm9Qdz5omAwcNqHJ5c1XjFHg' -ssh -pw '<MIKROTIK_PASSWORD>' 'admin@192.168.1.94' '<cmd>'` (o `-m archivo.rsc`). IPs: `192.168.1.94/24` (bridge1, gestión), `192.168.10.1/24` (bridge_lan, gateway clientes), `192.168.100.2/24` (bridge_admon, MGMT OLT).
- **Estado (2026-11-18):** balanceo PCC **33/67** entre **CLARO_1** (`11-WAN2`, DHCP **192.168.40.2/24**, gw 192.168.40.1, 1 regla `PCC CLARO1 3/2 33pct`) y **CLARO_2** (`10-WAN3`, estática 192.168.50.2/24, gw 192.168.50.1, 2 reglas `PCC CLARO2 3/0` y `3/1`). Movistar (`12-WAN1-BACKUP`) quedó **APAGADA** (interfaz `disabled=yes` desde 2026-11-18 10:15) y re-ordenada a **último recurso d3** en to_WAN2/to_WAN3 (ver sección 2026-11-18 abajo).
- **Latencia asimétrica medida (2026-11-19):** `/ping 1.1.1.1` (ruta host → gw CLARO_1 `192.168.40.1`) = **59,5 ms** y `/ping 9.9.9.9` (→ gw CLARO_2) = **9,6 ms**, ambas con 0% de pérdida y jitter <1 ms: no es congestión, es que CLARO_1 sale por una ruta más larga. Con PCC 33/67, **un tercio de las conexiones de cada cliente paga +50 ms por handshake/petición** → se percibe como "lentitud e intermitencia" al cargar webs que abren muchas conexiones. Si las quejas siguen, la palanca es mover el reparto (p. ej. 20/80) o dejar CLARO_1 solo como respaldo — sin tocar sesiones vivas, solo afecta conexiones nuevas.
- **Failover automático (reparado 2026-11-18):** rutas host de prueba en main (`1.1.1.1/32`→gw 192.168.40.1 Probe CLARO1, `9.9.9.9/32`→gw 192.168.50.1 Probe CLARO2, `1.0.0.1/32`→gw 192.168.1.1 Probe MOVISTAR) + blackhole d254 de cada una; scripts `WAN1/WAN2/WAN3-up/down` (policy=`read,write,test,policy,sensitive`, `dont-require-permissions=yes`) que desactivan/activan la ruta primaria `to_WAN*` por comment; netwatch hosts `1.1.1.1`, `9.9.9.9` y `1.0.0.1` (interval 30s, timeout 3s, packet-count 5, thr-loss-percent 80%). Caída silenciosa de Claro → **CLARO_2 (d2)**, Movistar solo si ambas Claro caen.
- **Red de clientes en `bridge_lan`:** puertos `1-LAN-OLT`, `ether2/3/7/8/9`, `sfp-sfpplus2/3/4`. IP `192.168.10.1/24` + `dhcp1` (lease 30m, pool 192.168.10.2-254). `12-WAN1-BACKUP`, `13-conf`, `sfp-sfpplus1` quedaron en bridge1. **Los ONTs no alcanzan `192.168.1.94`** (solo la red 192.168.1.x llega a gestión).
- **Rutas `main` invertidas (fix incidente WAN1):** `main`→CLARO_2 (192.168.50.1) **d5** primaria local + `main`→Movistar (192.168.1.1) **d6** respaldo. Así habilitar WAN1 ya no desvía el tráfico local del router a Movistar si está caído.
- **Mangle/NAT:** PCC `2/0`→WAN2_conn (CLARO_1), `2/1`→WAN3_conn (CLARO_2), `Mark WAN3` (in-interface=10-WAN3, antes de `Mark WAN1`); `Masq CLARO_1` (11-WAN2) y `Masq CLARO_2` (10-WAN3); `Clamp MSS WAN`. VLAN/GPPON de la OLT sin cambios. Interfaz `ether11` renombrada a `11-WAN2` (2026-08-17) — verificado que no rompió rutas/netwatch/scripts/mangle/NAT/DHCP; no quedan referencias a `ether11`.
- **Backups router:** `pre_balanceo_claro.backup/.rsc` (20:14, pre-cutover) y `post_balanceo_claro.backup/.rsc` (21:35, estado estable). `QoS-Clientes` apunta a 192.168.10.0/24 — sigue funcionando (ahora en bridge_lan).
- **Gotchas RouterOS 7.23.2:** `/ping` y `/tool netwatch` NO aceptan `routing-table`; `check-gateway=ping` al gateway local NO detecta caída silenciosa del proveedor; `/interface monitor-traffic` usa flag `once` (no `once=yes`); `/queue simple monitor` falla → usar `/queue simple print stats`; policy de scripts: `read,write,test,policy,sensitive` (`log` NO es válida; hardcodear, no vía `:local`). plink `-m` NO soporta `:foreach`/`:local` multilínea — los `.rsc` mutadores son una-línea con `[find ...]` inline. Runner `mikrotik/mikrotik/balanceo_fases/run_balanceo_fase.ps1` con fases: prerevision, backup, saneamiento, cutover, habilitar_wan, validacion, rollback, rollback_saneamiento.
- **plink y comillas (2026-11-18):** al pasar el comando como argumento, plink se come las `"` → RouterOS recibe `find comment=Default WAN2 CLARO1` y contesta `bad parameter WAN2` (esto mantuvo los scripts de failover rotos ~3 meses). **Todo comando que lleve comillas debe ir por `plink -m archivo.rsc`** (verificado: preserva `"` y `\"`).

### Incidente 2026-11-18 — sesiones de clientes "secuestradas" a Movistar + failover real reparado

**Síntoma:** clientes inestables (unos sí, otros no); el operador apagó `12-WAN1-BACKUP` y "mejoró".

**Causa raíz 1 — `Mark WAN1` sin `connection-mark=no-mark`:** la regla marcaba `WAN1_conn` a *cualquier* paquete que entrara por `bridge1` (donde vive el puerto de Movistar) **sobrescribiendo** la marca que PCC ya le había dado. Una sesión de cliente que caía al respaldo Movistar quedaba clavada en `to_WAN1` **de por vida** (TCP de horas/días), sin volver nunca a Claro. Evidencia: 25 conexiones de clientes reales (`192.168.10.85/.89/.108/.130/.133/.141/.146`) con `connection-mark=WAN1_conn` colgadas de la WAN ya apagada.

**Causa raíz 2 — el failover nunca existió:** `WAN2-down/up` y `WAN3-down/up` usaban `[find comment=Default WAN2 CLARO1]` sin comillas → **`bad parameter WAN2` en el 100% de las corridas** (`run-count` 183/186/241/243). Solo quedaba `check-gateway=ping` contra el gateway local, que **no** detecta caída silenciosa del proveedor (el CPE sigue respondiendo) → en una falla parcial, el tercio marcado a esa WAN quedaba en blackhole.

**Datos que lo confirman:** Movistar acumuló **14,2 TB RX / 2,3 TB TX** en 53 días de uptime (~25 Mbps promedio, **20% de todas las descargas** de clientes) — no era respaldo ocioso; entre el 26-sep y el 24-oct (CLARO_1 apagada) el tercio `WAN2_conn` vivió de Movistar. CLARO_1: **`link-downs=104`** desde el 25-sep, último corte 18-nov 03:01:20 (se reinicia por enchufe inteligente 03:30 y `CLARO1-REACTIVAR-0335` la revive 03:35).

**Cambios aplicados (2026-11-18, todos con Movistar apagada → cero impacto en sesiones vivas):**
1. `/ip firewall mangle set [find comment="Mark WAN1"] connection-mark=no-mark`.
2. Rutas host de prueba + blackhole: `1.0.0.1/32`→`192.168.1.1` (`Probe MOVISTAR (WAN1)`) + `Blackhole_Probe_MOVISTAR` d254.
3. Nuevo orden de respaldos (Movistar deja de ser el imán del tercio de CLARO_1): `to_WAN2` = **CLARO_1 d1 → CLARO_2 d2 → MOVISTAR d3**; `to_WAN3` = **CLARO_2 d1 → CLARO_1 d2 → MOVISTAR d3**; `to_WAN1` = **MOVISTAR d1 → CLARO_1 d2 → CLARO_2 d3** (nuevas rutas `Backup_WAN1_via_CLARO1` d2 y `Backup_WAN1_via_CLARO2` d3).
4. `Default WAN1` con `check-gateway=ping` (antes quedaba **activo** con la WAN muerta = blackhole garantizado para todo `WAN1_conn`).
5. Scripts corregidos (`comment="Default WAN2 CLARO1"` / `"Default WAN3 CLARO2"` / `"Default WAN1"`, mensajes de log reescritos) + nuevos `WAN1-down` / `WAN1-up` (probe 1.0.0.1).
6. Netwatch: `1.1.1.1`→`WAN2-up/down`, `9.9.9.9`→`WAN3-up/down`, nuevo `1.0.0.1`→`WAN1-up/down` (interval 30s, packet-count 5, thr-loss-percent 80%; cada script re-valida con 3 pings antes de tocar la ruta = anti-flap).

**Matriz de fallos esperada (ya probada por diseño):** falla CLARO_1 → `WAN2_conn` a CLARO_2 (d2) en <10s si es link-down, ~60-90s si es caída silenciosa (netwatch). Falla CLARO_2 → `WAN3_conn` a CLARO_1 (d2). Fallan ambas Claro → todo a Movistar (d3). Falla Movistar → nada se cae (solo su propio tráfico + `WAN1_conn`, que cae a CLARO_1 d2). **Ningún escenario deja blackhole.**

**Backups en el flash del router:** `pre-WAN1fix-20261118.backup/.rsc` (10:36) y `post-WANfailover-20261118.backup/.rsc` (10:48).

**Rollback:** `mangle set [find comment="Mark WAN1"] connection-mark=""`; devolver `distance=2` a `Backup WAN2/WAN3 via MOVISTAR` y `distance=3` a `Backup_WAN2_via_CLARO2`/`Backup_WAN3_via_CLARO1`; borrar `Backup_WAN1_via_CLARO*`, `Probe MOVISTAR (WAN1)`, `Blackhole_Probe_MOVISTAR`, scripts `WAN1-*` y el netwatch `1.0.0.1`.

**Riesgos/pendientes abiertos:** (a) `12-WAN1-BACKUP` está **dentro de bridge1** (comparte L2 con la red de gestión y su gateway es `192.168.1.1`) → el puerto de Movistar no es una interfaz WAN limpia; separarlo a su propio bridge queda pendiente. (b) La tabla `main` (tráfico del propio router + WG) sigue sin detección de caída silenciosa de CLARO_2: solo afecta al router, no a clientes. (c) `Masq` con `out-interface=bridge1` también enmascara tráfico LAN→192.168.1.x (inofensivo pero sucio). (d) `13-conf` acumula 139 flaps (bridge1, sin tráfico de clientes, DHCP client `client2` deshabilitado). (e) Peers WireGuard `admin-laptop` y `peer1` llenan el log con handshakes fallidos cada ~2 min (rotación del log ≈3,5 h). (f) Un failover siempre cuesta las sesiones ya marcadas a la WAN caída (el conntrack no se re-marca); solo las nuevas salen por el respaldo.

## OLT Uplink Migration: GE4 → SFP+ 10G (EN REVISIÓN — 2 CUTOVERS FALLIDOS 2026-08-11, REVERTIDO)

- **Estado actual:** el uplink activo es **`1-LAN-OLT` (GE4, 1G)**. `sfp-sfpplus1` (XGE1, 10G) está como bridge port **disabled** (`nexum-stage-olt10g`). Los 2 intentos del 2026-08-11 (11:18 y 11:34) fallaron y fueron revertidos. Plan definitivo con checklist de certeza en `mikrotik/olt/PLAN_MIGRACION_OLT_10G.md`; aplicar en madrugada, NO ejecutar aún.
- **Clave:** ambos puertos OLT (`ge 0/0/4` Index 786432 y `xge 0/0/1` Index 786433) son **access en VLAN 100** (`VlanMode=1, Pvid=100, Tag="", Untag="100"`). Los GPON siguen tagged en VLAN 100. El bridge `bridge1` del router tiene `vlan-filtering=no` (L2 puro sin tags); la segmentación VLAN vive en la OLT.
- **CUTOVER #1 (11:18) falló (outage):** `xge 0/0/1` estaba en trunk (`VlanMode=3, Pvid=1, Tag=100, Untag=1`): las tramas untagged del router caían en VLAN 1 y no llegaban a los GPON (VLAN 100). Fix vía `POST port_vlan_modify` Index `786433` → `{"VlanMode":1,"Pvid":100,"Tag":"","Untag":"100"}`.
- **CUTOVER #2 (11:34) falló en silencio (3h19m sin datos):** enlace SFP+ subía (10G) pero clientes sin DHCP/DNS/ARP (deassign masivo ~35 leases a las 12:01). **Causa raíz: `vlan1`** (VLAN 100, `use-service-tag=yes`, `l3-hw-offloading=yes`, IP 192.168.101.1/24) se movió a `sfp-sfpplus1` a las 11:42:40 mientras ese puerto era bridge port HW-offloaded. Regla: **`vlan1` NO se toca — permanece en `1-LAN-OLT`**. Solo se intercambian bridge ports.
- **Loop risk confirmado:** LLDP muestra que el router se ve a sí mismo por ambos puertos → la OLT puentea GE4↔XGE1 (mismo L2). **Nunca habilitar ambos bridge ports a la vez.** Tras validar 10G estable, deshabilitar `ge 0/0/4` en la OLT.
- **RouterOS `find` gotchas (vía plink batch):** `find where interface="X"` devuelve vacío; usar **`[find interface=X]`** (sin `where`, sin comillas). `find` asignado a `:local`/`:set` también devuelve vacío — usar disable/enable **inline** con `[find interface=X]`.
- **Validación:** ping a IPs de clientes individuales da timeout (bloquean ICMP); la métrica fiable es tráfico agregado de `QoS-Clientes` (rate bajada), eventos DHCP (`assigned`/`deassigned` de MACs `80:F7:A6:B7:*`) y MACs de clientes aprendidas en `sfp-sfpplus1` (`/interface bridge host print where interface=sfp-sfpplus1`).
- **Baseline de certeza (2026-08-11 15:10):** OLT xge 0/0/1 == ge 0/0/4 (access VLAN 100, verificado vía `port_vlan_list`). Router: bridge1 `vlan-filtering=no`, RSTP root. vlan1 → interface=1-LAN-OLT. DHCP dhcp1 en bridge1 (lease 30m, pool 192.168.10.2-254). sfp-sfpplus1 link 10G full duplex (DAC CAB-10GSFP-P1M), rx-loss no, tx-fault no.

## Mapa de Clientes e Instalaciones (2026-10-17)

- **Página:** `/mapa` (`frontend/src/components/map/ClientsMap.tsx`) — Leaflet 1.9 + react-leaflet 4.2 sobre tiles OpenStreetMap, pines `L.divIcon` (no los PNG de Leaflet). Filtros por estado/ciudad/sucursal/técnico/búsqueda, switch "Solo puntos ubicados" y switch "Solo puntos disponibles (retirados)" (marcadores en azul de marca = reutilizables). El ítem "Mapa" vive en `Sidebar.tsx`.
- **La coordenada vive en `installations`** (`latitude`, `longitude`, `locationSource`, `locationUpdatedAt`; migración `20261017120000-AddLocationToInstallations`), no en `clients`: el punto físico es lo que se instala, se retira y se reutiliza. Índice `IDX_installations_status_location (serviceStatus, latitude)`.
- **`locationSource`:** `manual` (pin en el mapa) · `geocoded` (exacto) · `geocoded_approx` (centro de vía/barrio: borrador a confirmar) · `gps`. El valor `geocoded_approx` se agregó en `20261017140000-AddApproximateLocationSource`.
- **Endpoints** (`routes/installations.ts`, declarados antes de `/:id`): `GET /api/installations/map` (filtros `status`, `city`, `sucursal`, `technician`, `reusable`, `withLocation=all`, `q`), `PATCH /api/installations/:id/location` (acepta `{latitude:null,longitude:null}` para borrar), `POST /api/installations/:id/geocode` (sugerencias, no guarda).
- **Geocodificación** — `backend/src/services/GeocodingService.ts`: usa **Google Geocoding** si existe `GOOGLE_MAPS_API_KEY`; si no, **Nominatim** (OSM, sin key). `normalizeAddress()` convierte "CL/CLL/CRA/AV… `#` cruce - placa" a "Calle 14B # 41A-38" y descarta apto/piso/torre.
- **Nominatim NO sirve para direcciones colombianas:** resuelve la vía pero ignora el cruce y la placa (`house=null`) y devuelve otro tramo de la calle — `CLL 13 # 40A-08` → Comuna 22 (Pance), `Calle 14B # 41A-38` → Localidad Antonio Nariño (Bogotá). La sintaxis de intersección (`Calle 13 & Carrera 40A`) tampoco funciona. **Se requiere Google** para llenar los ~90 puntos de Cali con precisión de placa.
- **Carga en lote:** `npm run geocode:installations -- [--dry-run] [--limit N] [--force] [--min-precision=exacta|aproximada|centro] [--provider=google|nominatim]` (`src/scripts/geocodeInstallations.ts`). Guarda `locationSource='geocoded'` cuando la precisión es `exacta` y `'geocoded_approx'` cuando es `aproximada`; lo que queda en `centro` (solo ciudad/barrio) y los errores se listan al final para ubicarlos a mano. Idempotente: omite las que ya tienen coordenada salvo `--force`.

## Backups y recuperación (2026-10-28)

- **MySQL del CRM (local):** cron `0 3 * * *` → `/home/ubuntu/imv_crm/tools/backup/backup_cron.sh` → `backup_db.sh`, dumps en `tools/backup/backups/` (retiene 30). El password se lee de `MYSQL_ROOT_PASSWORD` **dentro** del contenedor `imv_crm-db-1` (el literal hardcodeado que había quedó obsoleto y hacía fallar el dump en silencio). El script valida `gzip -t` + que existan `CREATE TABLE` y borra el archivo si sale vacío. Los `.sh` necesitan bit `+x` o cron falla con `Permission denied` (así estuvo roto del 21-jul al 28-oct-2026).
- **Imagen parcheada de Evolution:** `docker save evolution-api:patched-20261026-1618 | gzip -1` → `/home/ubuntu/backups/evolution-api-patched-20261026-1618.tar.gz` (415 MB, sha256 `c4cf8fa0…36f38`). Esa imagen no existe en ningún registry: solo en este host y en el backup.
- **Copia offsite:** cron `30 3 * * * sudo -n /home/ubuntu/backup-offsite/backup-restic.sh` → `restic` sobre `rclone` → Google Drive (`gdrive:imv-backups`, cuenta de 15 GiB). Incluye dumps MySQL del CRM, `pg_dumpall` de Chatwoot y de Evolution, `n8n_data` (workflows + credenciales), `evolution_instances` (sesión WhatsApp), `docker-compose.yml` + `.env` de todos los proyectos y la imagen de Evolution. Retención `--keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune` + `restic check --read-data-subset=5%`. Password en `/home/ubuntu/backup-offsite/restic-pass` (guardado también fuera del VPS: sin él los snapshots son ilegibles). Requiere `RCLONE_CONFIG=/home/ubuntu/.config/rclone/rclone.conf` porque corre como root.
- **Copia local (PC del admin):** `D:\Backups\imv-vps-20261028` — imagen parcheada de Evolution (sha256 `c4cf8fa0…36f38`) + los dumps de MySQL, bajada el 2026-10-28. Es manual: repetirla tras cada cambio grande. Los secretos (password de restic, token de Drive) viven en el CSV de credenciales del escritorio del admin y en el VPS, **nunca** en el repo.
- **Fuera de la copia:** `chatwoot_chatwoot_data` (662 MB, adjuntos), `/opt/nginx-proxy-manager/{data,letsencrypt}` (certificados), genieacs/ht-arch/directus, y los backups de la OLT (`OltBackupService` escribe en `backups/olt/` **dentro** del contenedor backend y purga a los 7 días → se pierden en cualquier rebuild).

## Testing
- No test suite configured. `npm test` in both frontend and backend prints "no test specified" / runs react-scripts test (no actual tests written).

## Notable Entity Fields Convention
- `createdAt` / `updatedAt` via `@CreateDateColumn` / `@UpdateDateColumn`.
- Soft delete via `@DeleteDateColumn` on `deletedAt` (Client, Installation entities).
- Enum columns use TypeORM `@Column({ type: 'enum', enum: [...] })`.

### CI/CD — GitHub Actions Secrets

Required in `https://github.com/zandres28/IMV_CRM/settings/secrets/actions`:

| Secret | Value | Purpose |
|--------|-------|---------|
| `VPS_HOST` | `149.130.162.188` | SSH host |
| `VPS_USER` | `ubuntu` | SSH user |
| `SSH_PRIVATE_KEY` | Content of `~/.ssh/github_actions_deploy` (RSA PEM format) | SSH key |
| `VPS_SSH_PORT` | `22` | SSH port |

`REPO_DIR` (`/home/ubuntu/imv_crm`) is no longer used by the CI script but can be kept for reference.

**Important:** `appleboy/*` actions require the SSH key in RSA PEM format (converted via `ssh-keygen -p -m PEM`). ED25519 keys are NOT compatible.

### Deploy Flow (`.github/workflows/deploy_frontend.yml`)
1. `actions/checkout@v5` — checkout code
2. `actions/setup-node@v4` — Node 18, cache npm
3. Build frontend with `REACT_APP_API_URL=/api`, `CI=false`, sourcemaps off, ESLint disabled
4. `appleboy/scp-action@v0.1.7` — copy `frontend/build/*` → `/tmp/frontend-build` on VPS (strip_components: 2)
5. `appleboy/ssh-action@v0.1.10` — find frontend container by name, `docker cp` build into `/usr/share/nginx/html/`, reload nginx

### Important: No `docker compose build` on VPS (OBSOLETO)

Históricamente el VPS solo tenía ~312Mi libres de RAM y `react-scripts build` no cabía; por eso el CI compilaba en el runner (ubuntu-latest) y solo transfería los artefactos. **Desde 2026-09-24 el VPS tiene 5.9GB RAM (~2.7GB libres, ~5.3GB swap) y un `npm run build` nativo SÍ funciona** (verificado en el propio VPS con `REACT_APP_API_URL=/api CI=false GENERATE_SOURCEMAP=false npm run build` → `main.db26ccdf.js`). Se puede compilar directamente en el VPS, pero el flujo CI (runner → scp → `docker cp`) sigue siendo el canónico para deploys por push.

Build nativo en VPS — gotchas 2026-09-24:
- **Permisos de root en el repo:** `frontend/build/static/css` y partes de `node_modules` podían quedar con owner `root` (de builds previos con sudo/root) → `EACCES` en `npm run build`/`npm ci`. Fix: `sudo rm -rf build node_modules`, luego `npm ci` como `ubuntu`.
- `node_modules` stale rompe el build (`Module not found: html5-qrcode`) → siempre `npm ci` (reinstala limpio: ~1412 paquetes, ~2 min).
- Verificar tras build: `grep -c localhost:3001 build/static/js/main.*.js` debe ser `0`.
- Inyectar al contenedor: limpiar artefactos CRA viejos del root (`index.html`, `static/`, `asset-manifest.json`, `manifest.json`, `logo192.png`, `logo512.png`, y un eventual `build/` anidado por `scp -r build /tmp/fdb` con destino ya existente), luego `docker cp build/. imv_crm-frontend-1:/usr/share/nginx/html/` + `nginx -s reload`. No usar `scp -r build /tmp/fdb` si `/tmp/fdb` ya existe (deja `build/` anidado y el root sigue con el bundle viejo).

### CRITICAL — Manual frontend build & deploy (2026-08-13 incident)
- **Always build with `REACT_APP_API_URL=/api`** for VPS deploy. Without it, the SPA wires `axios` to the default `http://localhost:3001/api`, so users on `imvcrm.duckdns.org` hit their OWN localhost → `ERR_CONNECTION_REFUSED` on every request. Verify after build: `grep -c localhost:3001 build/static/js/main.*.js` must be `0`.
- **`frontend/public/index.html` is a build template** — do NOT let tools inject a dev `<script src="http://localhost:8400/live.js?...">` into it (e.g. "impeccable-live"). If present, it ships into production and the browser logs ERR_CONNECTION_REFUSED for localhost:8400 on every page. Remove that script before building. Current file is clean (no live.js).
- Exact manual frontend deploy command: `$env:CI="false"; $env:GENERATE_SOURCEMAP="false"; $env:REACT_APP_API_URL="/api"; npm run build` → `scp -r build ubuntu@149.130.162.188:/tmp/fdb` → `docker cp /tmp/fdb/. imv_crm-frontend-1:/usr/share/nginx/html/` → `docker exec imv_crm-frontend-1 nginx -s reload`.
- Prefer pushing to master and letting `deploy_frontend.yml` CI run (it already sets `REACT_APP_API_URL=/api`, `CI=false`, sourcemaps off, ESLint disabled). Manual deploy must replicate those flags to avoid these regressions.
- After manual deploy, clean stale bundles: old `main.*.js` artifacts can remain in the container and mask the real issue — verify which hash `index.html` references and check counts for `localhost:3001` / `localhost:8400`.

### CI Deploy Keys on VPS
- `~/.ssh/authorized_keys` has 4 entries:
  - Original `imv_oracle_srv` key (ED25519, for manual admin SSH)
  - `github_actions_deploy` key (RSA 4096 PEM, for appleboy/* CI actions)

# Design Context

See `PRODUCT.md` (strategy) and `DESIGN.md` (visual system) for full documentation. Quick reference:

- **Register:** product (CRM dashboard/admin tool for ISP management)
- **Platform:** web (React SPA)
- **Shell:** dark sidebar (`#0B1020`) + dark AppBar (`#121833`) on light page body (`#F4F6FB`). No toggle — dual identity is fixed.
- **Brand color:** `#2D5BFF` (Azul Corporativo), used on ≤15% of any screen. One primary button per view.
- **Accent:** `#00D4A6` (Verde Ingeniería) for success/secondary actions.
- **Typography:** Bricolage Grotesque (headings, 700, -0.02em tracking) + DM Sans (body, 400, 14px).
- **Components:** MUI 5 via `sx` prop only (no `styled()`). All theme overrides in `frontend/src/theme.ts`.
- **Elevation:** Flat at rest; shadow on hover/modal (3 levels). Cards have 16px radius, buttons 10px.
- **Anti-reference:** Legacy ISP software — no dense borders, cramped tables, or inconsistent icons.

## Response Style
CRITICAL: Never use structured headers like "Objective", "Important Details", "Work State", "Next Move", "Blocked", "Active", "Completed", or "Relevant Files". Answer in 1-3 sentences. No preambles. No summaries. No analysis of your own actions. Just answer the question directly.
