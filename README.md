# Bookmark Sync

Extensión Manifest V3 para sincronizar marcadores entre Firefox y navegadores Chromium de escritorio usando un archivo `bookmarks.html` en GitHub. Puedes usar un repositorio (preferiblemente privado) o un Gist secreto. No necesita compilación ni dependencias.

## Instalar la extensión

Descarga este repositorio y descomprime el ZIP, o ejecuta `git clone https://github.com/afganoid/bookmark-sync.git`.

- **Chrome, Chromium, Vivaldi, Brave o Edge:** abre `chrome://extensions` (en Vivaldi, Brave o Edge también puedes usar `vivaldi://extensions`, `brave://extensions` o `edge://extensions`). Activa **Modo desarrollador**, pulsa **Cargar descomprimida** y selecciona **`extension/`**.
- **Firefox 121 o posterior:** abre `about:debugging#/runtime/this-firefox`, pulsa **Cargar complemento temporal…** y selecciona **`extension/manifest.json`**. Vuelve a cargar el complemento después de reiniciar Firefox.

Abre **Bookmark Sync** desde el menú de extensiones y entra en **Configuración**. Esta versión no se instala en Safari ni en Vivaldi para iPhone.

## Configurar GitHub

- **Gist privado (secreto):** pulsa **Iniciar sesión con GitHub**, abre GitHub e introduce el código que muestra la extensión. Mantén abierta la configuración hasta completar la autorización. La extensión solo pide acceso a Gists y busca automáticamente un Gist secreto de tu cuenta con `bookmarks.html`, dando preferencia al que se llama «Bookmark Sync». Si ya elegiste un Gist, no lo reemplaza; si tienes un repositorio guardado, se conserva hasta que guardes el cambio de destino.
- Si no se detecta un Gist automáticamente, en **Destino** puedes pulsar **Detectar mi Gist**, **Crear Gist privado** o indicar el ID de uno que ya tengas (el último segmento de su URL). Como alternativa al inicio de sesión, abre **Usar un token manual** para crear y pegar un PAT clásico con permiso `gist`.
- **Repositorio:** crea un [PAT de permisos granulares](https://github.com/settings/personal-access-tokens/new) limitado al repositorio elegido, con **Contents: Read and write**. Pégalo en **Usar un token manual** e indica propietario, repositorio y ruta del archivo (por ejemplo, `bookmarks.html` o `copias/bookmarks.html`). Si omites la rama, se usa la predeterminada. El repositorio debe tener una rama inicial y el token debe poder escribir en ella.

Pulsa **Probar conexión** para comprobar el acceso de lectura y luego **Guardar**. Si el navegador pide acceso a `api.github.com`, a `gist.githubusercontent.com` (para leer archivos grandes de Gists) o a `github.com` (para el inicio de sesión con código), concédelo. Repite la configuración en cada navegador con el mismo destino; la extensión guarda el token en el perfil local, no en el archivo de marcadores. Un Gist secreto no está cifrado y cualquiera que conozca su enlace puede leerlo. Si tus marcadores contienen enlaces sensibles, usa un repositorio privado y revisa su lista de colaboradores.

## Editar marcadores

Abre **Abrir editor** desde la extensión para editar en una pestaña con tu conexión de GitHub ya configurada. Para publicarlo como sitio independiente, activa GitHub Pages en **Settings → Pages**, selecciona la rama principal y **`/docs`**. En la página publicada, pega un PAT con acceso al mismo Gist privado o repositorio; puedes usar **Detectar mi Gist**. Usa solo una página publicada desde un repositorio que controles: el destino se recuerda, pero el token solo se conserva durante la sesión de la pestaña.

Arrastra marcadores o carpetas hacia el borde de otra fila para reordenarlos o hacia el centro de una carpeta para moverlos dentro. También puedes cambiar el título y la URL, renombrar o crear carpetas y borrar elementos. **Guardar en GitHub** actualiza `bookmarks.html`; los demás navegadores reciben los cambios en la próxima sincronización.

## Sincronizar sin duplicados

- **Sincronizar ahora:** combina los marcadores sin duplicados la primera vez. A partir de esa copia en común, propaga eliminaciones y cambios de orden; si solo cambió un lado, se usa esa versión directamente. Si los dos lados reordenaron la misma carpeta de forma distinta, tiene prioridad el orden de GitHub.
- **Subir a GitHub:** reemplaza el archivo remoto con la copia local sin duplicados.
- **Bajar de GitHub:** reemplaza los marcadores locales con la copia remota sin duplicados. Exporta una copia local desde el navegador antes de reemplazarlos.
- **Limpiar duplicados locales:** limpia el navegador sin usar GitHub. La ventana de la extensión muestra el conteo antes de cambiar nada.

Al leer una copia remota, la extensión exige la cabecera Netscape de `bookmarks.html` e ignora enlaces ejecutables (`javascript:`, `vbscript:` y `data:`). El resumen indica cuántos marcadores locales tienen esos enlaces: si solo existen en un navegador, no llegan al otro y el total puede diferir.

Para evitar la duplicación de Bookmark Hub, la extensión aplana copias anidadas de las raíces conocidas (por ejemplo, otra «Barra de marcadores» dentro de la barra). Une carpetas hermanas con el mismo nombre sin distinguir mayúsculas o espacios al principio y al final, y compara las URL normalizando el esquema, el servidor, el puerto predeterminado y la barra de la raíz. Conserva la ruta, la consulta, el fragmento y las carpetas vacías al sincronizar. **Limpiar duplicados locales** sí elimina carpetas vacías. El modo **Global** conserva una copia por URL; **Por carpeta** permite conservar la misma URL en carpetas distintas.

La sincronización automática es opcional: comprueba al arrancar, unos segundos después de agregar, editar, mover o borrar marcadores, y periódicamente mientras el navegador está abierto. Si no hay cambios, no reescribe el archivo ni toca los marcadores locales.

Para un mismo Gist, evita sincronizar desde dos navegadores a la vez: GitHub no ofrece el control de versiones de la API de repositorios para las escrituras de Gists. Si tu navegador no expone una carpeta para marcadores móviles, se guardan en «Marcadores móviles (Bookmark Sync)» dentro de Otros marcadores. El menú de marcadores de Firefox se conserva en su raíz original; en otros navegadores aparece como «Marcadores del menú (Bookmark Sync)» dentro de Otros marcadores. Esta versión sincroniza las carpetas principales editables, no los marcadores administrados por políticas, ni los separadores, iconos, etiquetas o fechas de creación.

## Pruebas

Con Node.js 20 o posterior:

```sh
npm test
```
