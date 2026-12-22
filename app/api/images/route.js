import { query } from '../../../lib/db.js';
import { requireUser } from '../../../lib/auth.js';
import { ok, fail } from '../../../lib/api.js';

export const dynamic = 'force-dynamic';

/** GET /api/images - the OS image catalogue offered to tenants. */
export async function GET() {
  try {
    await requireUser();
    const images = await query(
      'SELECT id, name, os_family, min_ram_gb, description FROM images ORDER BY id'
    );
    return ok({
      images: images.map((image) => ({
        id: image.id,
        name: image.name,
        osFamily: image.os_family,
        minRamGb: image.min_ram_gb,
        description: image.description,
      })),
    });
  } catch (error) {
    return fail(error);
  }
}
