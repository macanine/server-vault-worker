import { copyFile, mkdir } from 'node:fs/promises';

const vendor = new URL('../public/vendor/', import.meta.url);
await mkdir(vendor, { recursive: true });
await copyFile(new URL('../node_modules/bootstrap/dist/css/bootstrap.min.css', import.meta.url), new URL('bootstrap.min.css', vendor));
await copyFile(new URL('../node_modules/bootstrap/LICENSE', import.meta.url), new URL('bootstrap.LICENSE', vendor));
const icons = new URL('../node_modules/bootstrap-icons/font/', import.meta.url);
await mkdir(new URL('fonts/', vendor), { recursive: true });
for (const file of ['bootstrap-icons.min.css', 'fonts/bootstrap-icons.woff2', 'fonts/bootstrap-icons.woff']) {
  await copyFile(new URL(file, icons), new URL(file, vendor));
}
await copyFile(new URL('../node_modules/bootstrap-icons/LICENSE', import.meta.url), new URL('bootstrap-icons.LICENSE', vendor));
