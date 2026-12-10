import { redirect } from 'next/navigation';
import { getAssetPlaces } from '@/app/actions/asset-tracking';
import { getTenantInfo } from '@/app/actions/workspace';
import { PlaceForms } from '@/components/assets/asset-tracking-forms';
import { BookOneShell } from '@/components/layout/bookone-shell';
import { assertScreenAccess, jobCanWrite } from '@/lib/access';

export const metadata = { title: 'Areas and departments · BookOne' };

/** Areas inside locations and departments, for where assets are and who holds them (docs/ASSETS_MODULE_DESIGN.md section 3). */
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

  return (
    <BookOneShell active="Areas and departments" tenant={tenant}>
      <div className="workspace ux-page">
        <h1 className="sr-only">Areas and departments</h1>
        <div className="ux-split">
          <div className="ux-main">
            <section className="ux-card" aria-label="Locations and areas">
              <div className="ux-card-head">
                <h2>Locations and their areas</h2>
                <span>Locations and brands come from Company settings; an asset at a location of a brand belongs to that brand</span>
              </div>
              {places.locations.length === 0 ? (
                <p className="ux-empty">No locations yet. Add them in Company → Locations; then add areas here.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table asset-table">
                    <thead>
                      <tr>
                        <th>Location</th>
                        <th>Brand</th>
                        <th>Areas</th>
                      </tr>
                    </thead>
                    <tbody>
                      {places.locations.map((l) => {
                        const areas = places.areas.filter((a) => a.locationId === l.id);
                        return (
                          <tr key={l.id}>
                            <td>
                              <strong>{l.name}</strong>
                            </td>
                            <td>{l.brand ?? <span className="asset-muted">Any brand</span>}</td>
                            <td className="asset-wrap">
                              {areas.length ? areas.map((a) => `${a.name}${a.assets ? ` (${a.assets})` : ''}`).join(', ') : <span className="asset-muted">None</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="ux-card" aria-label="Departments">
              <div className="ux-card-head">
                <h2>Departments</h2>
                <span>Staff members are contacts marked as staff</span>
              </div>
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
                          <td>{d.name}</td>
                          <td className="num">{d.assets}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <aside className="ux-guide" aria-label="Add">
            <PlaceForms locations={places.locations.map((l) => ({ id: l.id, name: l.name }))} canWrite={canWrite} />
            {!canWrite ? <p>Your job can look at areas and departments but not add them.</p> : null}
          </aside>
        </div>
      </div>
    </BookOneShell>
  );
}
