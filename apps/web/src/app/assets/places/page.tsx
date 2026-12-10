import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAssetPlaces } from '@/app/actions/asset-tracking';
import { getTenantInfo } from '@/app/actions/workspace';
import { AssetTabs } from '@/components/assets/asset-tabs';
import { PlaceAddForm } from '@/components/assets/asset-tracking-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Areas and departments · BookOne' };

/**
 * Areas inside locations and departments, for where assets are and who holds them (docs/ASSETS_MODULE_DESIGN.md section 3).
 * One tab each (owner request 2026-12-10): a list with its add line above it.
 */
export default async function AssetPlacesPage() {
  let tenant;
  let places;
  try {
    [tenant, places] = await Promise.all([getTenantInfo(), getAssetPlaces()]);
  } catch {
    redirect('/login?from=/assets/places');
  }
  await assertScreenAccess('/assets', 'read');
  const canWrite = Boolean(tenant.modules?.assets) && jobCanWrite(tenant, 'Fixed assets');
  const locationName = new Map(places.locations.map((l) => [l.id, l]));
  const areas = [...places.areas].sort((a, b) => (locationName.get(a.locationId)?.name ?? '').localeCompare(locationName.get(b.locationId)?.name ?? '') || a.name.localeCompare(b.name));
  const locations = places.locations.map((l) => ({ ...l, areas: places.areas.filter((a) => a.locationId === l.id).length }));

  return (
    <BookOneShell active="Areas and departments" tenant={tenant}>
      <div className="workspace ux-page asset-page">
        <h1 className="sr-only">Areas and departments</h1>
        <AssetTabs
          backHref="/assets"
          backLabel="Asset register"
          tabs={[
            { id: 'areas', label: 'Areas', count: areas.length },
            { id: 'departments', label: 'Departments', count: places.departments.length },
            { id: 'locations', label: 'Locations', count: locations.length },
          ]}
          panels={{
            areas: (
              <section className="ux-card" aria-label="Areas">
                <div className="ux-card-head">
                  <h2>Areas</h2>
                  <span>A floor, room or bay inside a location, to say exactly where an asset is</span>
                </div>
                {canWrite && places.locations.length ? <PlaceAddForm kind="area" locations={places.locations.map((l) => ({ id: l.id, name: l.name }))} /> : null}
                {places.locations.length === 0 ? (
                  <p className="ux-empty">
                    No locations yet. Add your shops, offices and warehouses in <Link href="/company/locations">Company → Locations</Link>; then add their areas here.
                  </p>
                ) : areas.length === 0 ? (
                  <p className="ux-empty">No areas yet. Assets can still be placed at a location without an area.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table asset-table">
                      <thead>
                        <tr>
                          <th>Area</th>
                          <th>Location</th>
                          <th>Brand</th>
                          <th className="num">Assets in use</th>
                        </tr>
                      </thead>
                      <tbody>
                        {areas.map((a) => {
                          const l = locationName.get(a.locationId);
                          return (
                            <tr key={a.id}>
                              <td className="asset-wrap">
                                <strong>{a.name}</strong>
                              </td>
                              <td className="asset-wrap">{l?.name ?? '—'}</td>
                              <td>{l?.brand ?? <span className="asset-muted">Any brand</span>}</td>
                              <td className="num">
                                {a.assets ? <Link href={`/assets?location=${a.locationId}&q=${encodeURIComponent(a.name)}`}>{a.assets}</Link> : 0}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ),
            departments: (
              <section className="ux-card" aria-label="Departments">
                <div className="ux-card-head">
                  <h2>Departments</h2>
                  <span>Assets can be with a department instead of a person; people are contacts marked as staff</span>
                </div>
                {canWrite ? <PlaceAddForm kind="department" locations={[]} /> : null}
                {places.departments.length === 0 ? (
                  <p className="ux-empty">No departments yet.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table asset-table">
                      <thead>
                        <tr>
                          <th>Department</th>
                          <th className="num">Assets held</th>
                        </tr>
                      </thead>
                      <tbody>
                        {places.departments.map((d) => (
                          <tr key={d.id}>
                            <td className="asset-wrap">
                              <strong>{d.name}</strong>
                            </td>
                            <td className="num">{d.assets}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ),
            locations: (
              <section className="ux-card" aria-label="Locations">
                <div className="ux-card-head">
                  <h2>Locations</h2>
                  <span>
                    From <Link href="/company/locations">Company → Locations</Link>; an asset at a location of a brand belongs to that brand
                  </span>
                </div>
                {locations.length === 0 ? (
                  <p className="ux-empty">
                    No locations yet. Add them in <Link href="/company/locations">Company → Locations</Link>.
                  </p>
                ) : (
                  <div className="table-wrap">
                    <table className="table asset-table">
                      <thead>
                        <tr>
                          <th>Location</th>
                          <th>Brand</th>
                          <th className="num">Areas</th>
                        </tr>
                      </thead>
                      <tbody>
                        {locations.map((l) => (
                          <tr key={l.id}>
                            <td className="asset-wrap">
                              <strong>{l.name}</strong>
                            </td>
                            <td>{l.brand ?? <span className="asset-muted">Any brand</span>}</td>
                            <td className="num">{l.areas}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ),
          }}
        />
        {!canWrite ? <p className="asset-muted">Your job can look at areas and departments but not add them.</p> : null}
      </div>
    </BookOneShell>
  );
}
