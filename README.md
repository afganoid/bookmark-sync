# Bookmark Sync

Extensión Manifest V3 para sincronizar marcadores entre navegadores Chromium usando un archivo `bookmarks.html` en GitHub. Puedes usar un repositorio (preferiblemente privado) o un Gist secreto. No necesita compilación ni dependencias.

## Instalar la extensión

1. Descarga este repositorio y descomprime el ZIP, o ejecuta `git clone https://github.com/doliaku/bookmark-sync.git`.
2. Abre la página de extensiones: `chrome://extensions` en Chrome o Chromium, `brave://extensions` en Brave o `edge://extensions` en Edge.
3. Activa **Modo desarrollador**, pulsa **Cargar descomprimida** y selecciona la carpeta **`extension/`**.
4. Abre **Bookmark Sync** desde el menú de extensiones y entra en **Configuración**.

## Configurar GitHub

- **Gist privado (secreto):** crea un [PAT clásico](https://github.com/settings/tokens) con el permiso `gist`. Pégalo en **Configuración** y pulsa **Crear Gist privado**, o indica el ID de un Gist secreto que ya tengas. El ID es el último segmento de la URL del Gist.
- **Repositorio:** crea un [PAT de permisos granulares](https://github.com/settings/personal-access-tokens/new) limitado al repositorio elegido, con **Contents: Read and write**. Indica propietario, repositorio y ruta del archivo (por ejemplo, `bookmarks.html` o `copias/bookmarks.html`). Si omites la rama, se usa la predeterminada. El repositorio debe tener una rama inicial y el token debe poder escribir en ella.

Pulsa **Probar conexión** para comprobar el acceso de lectura y luego **Guardar**. Repite la configuración en cada navegador con el mismo destino; el token se guarda en el perfil local, no en GitHub ni en el archivo de marcadores. Un Gist secreto no está cifrado y cualquiera que conozca su enlace puede leerlo. Si tus marcadores contienen enlaces sensibles, usa un repositorio privado y revisa su lista de colaboradores.

## Sincronizar sin duplicados

- **Sincronizar (combinar):** une los marcadores locales y remotos, elimina duplicados y aplica el resultado a ambos lados. No propaga eliminaciones: un marcador que siga presente en el otro lado volverá a aparecer.
- **Subir a GitHub:** reemplaza el archivo remoto con la copia local sin duplicados.
- **Bajar de GitHub:** reemplaza los marcadores locales con la copia remota sin duplicados. Exporta una copia local desde el navegador antes de reemplazarlos.
- **Limpiar duplicados locales:** limpia el navegador sin usar GitHub. La ventana de la extensión muestra el conteo antes de cambiar nada.

Para evitar la duplicación de Bookmark Hub, la extensión aplana copias anidadas de las raíces conocidas (por ejemplo, otra «Barra de marcadores» dentro de la barra). Une carpetas hermanas con el mismo nombre sin distinguir mayúsculas o espacios al principio y al final, elimina carpetas vacías y compara las URL normalizando el esquema, el servidor, el puerto predeterminado y la barra de la raíz. Conserva la ruta, la consulta y el fragmento. El modo **Global** conserva una copia por URL; **Por carpeta** permite conservar la misma URL en carpetas distintas. Repetir una combinación no vuelve a agregar copias.

La sincronización automática es opcional y combina marcadores periódicamente mientras el navegador está abierto. Para un mismo Gist, evita sincronizar desde dos navegadores a la vez: GitHub no ofrece el control de versiones de la API de repositorios para las escrituras de Gists. Si tu navegador no expone una carpeta para marcadores móviles, se guardan en «Marcadores móviles (Bookmark Sync)» dentro de Otros marcadores. Esta versión sincroniza las carpetas principales editables, no los marcadores administrados por políticas, ni los iconos, etiquetas o fechas de creación.

## Pruebas

Con Node.js 20 o posterior:

```sh
npm test
```
