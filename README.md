# Mis finanzas

App personal de finanzas para el celular: ingresos, gastos, compras, cuentas, gastos fijos automáticos y metas de ahorro.

Se abre en https://martinadrianmol.github.io/finanzas/ y se instala en el iPhone desde Safari con **Compartir → Agregar a pantalla de inicio**.

Los datos se guardan solo en el celular (no en este repositorio). Usa **Cuentas → Guardar copia** para respaldarlos.

## Banco automático (buzón)

`buzon/worker.js` es un Cloudflare Worker con una base D1 (binding `DB`). El atajo del iPhone envía cada SMS o correo del banco a `POST /in` con `{clave, texto}`; la app los recoge con `GET /out` y confirma con `POST /ack`. Cada persona tiene su propia clave (la genera la app); en la base solo se guarda una huella de la clave y los mensajes se borran al recogerse.
