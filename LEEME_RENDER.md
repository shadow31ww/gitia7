# Bloquelandia · Multijugador (Isla libre) en Render

Archivos de esta carpeta:

| Archivo | Para qué sirve |
|---|---|
| `index.html` | El juego completo (con el botón «🌐 Multijugador (Isla libre)») |
| `server.js` | Servidor Node: entrega el juego y maneja las salas por WebSocket (`/ws`) |
| `package.json` | Dependencias (solo `ws`) y comando de arranque |
| `render.yaml` | Configuración opcional para que Render se arme solo |
| `.gitignore` | Evita subir `node_modules` |

> Importante: los cinco archivos deben quedar **en la raíz** del repositorio (sin subcarpetas).

## Pasos para subirlo a Render

1. **Crea una cuenta en GitHub** (gratis) si no tienes una: https://github.com
2. **Crea un repositorio nuevo** (por ejemplo `bloquelandia`) y sube estos archivos: `index.html`, `server.js`, `package.json`, `render.yaml` y `.gitignore`.
   - Desde la web: *Add file → Upload files*, arrastra los cinco archivos y pulsa *Commit changes*.
   - `index.html` pesa unos 850 KB; GitHub lo acepta sin problema.
3. **Crea una cuenta en Render**: https://render.com (puedes entrar con tu cuenta de GitHub).
4. En Render pulsa **New + → Web Service** y elige **Build and deploy from a Git repository**. Conecta tu GitHub y selecciona el repositorio.
5. Configura así (si usaste `render.yaml`, Render ya lo rellena):
   - **Runtime / Language:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
   - **Health Check Path (Advanced):** `/healthz`
6. Pulsa **Create Web Service** y espera a que el estado diga **Live** (1 a 3 minutos).
7. Render te da una dirección como `https://bloquelandia.onrender.com`. **Esa dirección es el juego**: ábrela en el navegador y comparte el enlace con tus amigos.

## Cómo jugar en línea

1. Abre tu dirección de Render (cada jugador, en su navegador).
2. En el menú principal pulsa **🌐 Multijugador (Isla libre)**.
3. Escribe tu nombre y un **código de sala** (3 a 12 letras o números). La contraseña es opcional.
4. El primero pulsa **➕ Crear sala**. Los demás escriben el mismo código (y la contraseña, si hay) y pulsan **🚪 Unirme**. Máximo 8 jugadores por sala.
5. El campo «Servidor» ya viene con la dirección correcta cuando abres el juego desde Render. Solo hay que cambiarlo si abres `index.html` desde tu computadora: ahí escribe `wss://TU-APP.onrender.com`.
6. Dentro del juego: **T** abre el chat (Enter envía, Esc cancela). Arriba a la izquierda ves quién está en la sala.

## Qué se comparte y qué no

- Se comparte: **la misma isla** (misma semilla), la **posición y animación** de cada jugador, los **autos que manejan** (se ven como autos con el nombre), el **chat** y los **bloques que se ponen o rompen** (cerca del jugador que los edita). Quien entra tarde recibe los cambios que ya se hicieron.
- No se comparte: el tráfico y los peatones (cada quien ve los suyos), la hora del día, el dinero, el inventario, la policía, ni el modo historia (la historia sigue siendo de un solo jugador). Los jugadores no se pueden dañar entre sí.
- Las salas no se guardan: al salir todos, la sala se borra a los 10 minutos.

## Cosas del plan gratuito de Render

- Si nadie entra en 15 minutos, el servicio se **duerme**. La primera visita después tarda hasta ~1 minuto en despertar; el juego espera hasta 90 s antes de avisar de un error.
- Una sala activa mantiene el servicio despierto mientras haya jugadores conectados.
- Si quieres evitar el sueño, puedes usar un plan de pago o un servicio de «ping» externo que visite `/healthz` cada 10 minutos.

## Probarlo en tu computadora (opcional)

```
npm install
npm start
```

Abre http://localhost:3000 en dos pestañas y entra a la misma sala.

## Solución de problemas

- **«El servidor no respondió»**: espera un minuto (puede estar despertando) y vuelve a intentarlo; revisa que el campo Servidor tenga tu dirección de Render.
- **«Contraseña incorrecta» / «Esa sala no existe»**: el código se escribe sin importar mayúsculas; revisa la contraseña y que la sala ya esté creada.
- **No te ves con tus amigos**: confirma que todos usan el mismo código y que ven el mismo nombre de sala arriba a la izquierda.
- En Render, abre la pestaña **Logs** para ver errores del servidor.
