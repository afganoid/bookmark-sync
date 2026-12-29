# Bookmark Sync

Extensión Manifest V3 para sincronizar marcadores entre Firefox y navegadores Chromium de escritorio usando un archivo `bookmarks.html` en GitHub. Puedes usar un repositorio (preferiblemente privado) o un Gist secreto. No necesita compilación ni dependencias.

## Instalar la extensión

Descarga este repositorio y descomprime el ZIP, o ejecuta `git clone https://github.com/doliaku/bookmark-sync.git`.

- **Chrome, Chromium, Vivaldi, Brave o Edge:** abre `chrome://extensions` (en Vivaldi, Brave o Edge también puedes usar `vivaldi://extensions`, `brave://extensions` o `edge://extensions`). Activa **Modo desarrollador**, pulsa **Cargar descomprimida** y selecciona **`extension/`**.
- **Firefox 121 o posterior:** abre `about:debugging#/runtime/this-firefox`, pulsa **Cargar complemento temporal…** y selecciona **`extension/manifest.json`**. Vuelve a cargar el complemento después de reiniciar Firefox.

Abre **Bookmark Sync** desde el menú de extensiones y entra en **Configuración**. Esta versión no se instala en Safari ni en Vivaldi para iPhone.

## Configurar GitHub

- **Gist privado (secreto):** en **Cuenta de GitHub**, pulsa **Crear token rápido en GitHub** para generar un PAT clásico con permiso `gist` en este navegador y pégalo en **Configuración**. Así puedes generar un token propio en cada equipo sin enviártelo. Como alternativa, abre **Iniciar sesión con código (GitHub Device Flow)**, indica el Client ID de una [aplicación OAuth](https://github.com/settings/developers) con Device Flow activado y genera un código. Cópialo en GitHub y mantén abierta la configuración hasta que se guarde el token. Este flujo solo concede acceso a Gists.
- En **Destino**, **Detectar mi Gist** busca un Gist secreto de tu cuenta con `bookmarks.html` y da preferencia al que se llama «Bookmark Sync». También puedes pulsar **Crear Gist privado** o indicar el ID de uno que ya tengas (el último segmento de su URL).
- **Repositorio:** crea un [PAT de permisos granulares](https://github.com/settings/personal-access-tokens/new) limitado al repositorio elegido, con **Contents: Read and write**. Indica propietario, repositorio y ruta del archivo (por ejemplo, `bookmarks.html` o `copias/bookmarks.html`). Si omites la rama, se usa la predeterminada. El repositorio debe tener una rama inicial y el token debe poder escribir en ella.

Pulsa **Probar conexión** para comprobar el acceso de lectura y luego **Guardar**. Si el navegador pide acceso a `api.github.com`, a `gist.githubusercontent.com` (para leer archivos grandes de Gists) o a `github.com` (para el inicio de sesión con código), concédelo. Repite la configuración en cada navegador con el mismo destino; la extensión guarda el token en el perfil local, no en el archivo de marcadores. Un Gist secreto no está cifrado y cualquiera que conozca su enlace puede leerlo. Si tus marcadores contienen enlaces sensibles, usa un repositorio privado y revisa su lista de colaboradores.

## Sincronizar sin duplicados

- **Sincronizar ahora:** une los marcadores locales y remotos, elimina duplicados y aplica el resultado a ambos lados. No propaga eliminaciones: un marcador que siga presente en el otro lado volverá a aparecer.
- **Subir a GitHub:** reemplaza el archivo remoto con la copia local sin duplicados.
- **Bajar de GitHub:** reemplaza los marcadores locales con la copia remota sin duplicados. Exporta una copia local desde el navegador antes de reemplazarlos.
- **Limpiar duplicados locales:** limpia el navegador sin usar GitHub. La ventana de la extensión muestra el conteo antes de cambiar nada.

Al leer una copia remota, la extensión exige la cabecera Netscape de `bookmarks.html` e ignora enlaces ejecutables (`javascript:`, `vbscript:` y `data:`). El resumen indica cuántos marcadores locales tienen esos enlaces: si solo existen en un navegador, no llegan al otro y el total puede diferir.

Para evitar la duplicación de Bookmark Hub, la extensión aplana copias anidadas de las raíces conocidas (por ejemplo, otra «Barra de marcadores» dentro de la barra). Une carpetas hermanas con el mismo nombre sin distinguir mayúsculas o espacios al principio y al final, elimina carpetas vacías y compara las URL normalizando el esquema, el servidor, el puerto predeterminado y la barra de la raíz. Conserva la ruta, la consulta y el fragmento. El modo **Global** conserva una copia por URL; **Por carpeta** permite conservar la misma URL en carpetas distintas. Repetir una combinación no vuelve a agregar copias.

La sincronización automática es opcional y combina marcadores periódicamente mientras el navegador está abierto. Para un mismo Gist, evita sincronizar desde dos navegadores a la vez: GitHub no ofrece el control de versiones de la API de repositorios para las escrituras de Gists. Si tu navegador no expone una carpeta para marcadores móviles, se guardan en «Marcadores móviles (Bookmark Sync)» dentro de Otros marcadores. El menú de marcadores de Firefox se conserva en su raíz original; en otros navegadores aparece como «Marcadores del menú (Bookmark Sync)» dentro de Otros marcadores. Esta versión sincroniza las carpetas principales editables, no los marcadores administrados por políticas, ni los separadores, iconos, etiquetas o fechas de creación.

## Pruebas

Con Node.js 20 o posterior:

```sh
npm test
```
