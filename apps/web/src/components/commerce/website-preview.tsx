/**
 * A drawn preview of the Mobile Shop template from its settings (design section 9: "Design: template settings form plus preview").
 * It shows what the colours, text and sections do; the real page is drawn by the shop app (release R2d) from the same settings.
 */
type Settings = Record<string, string | number | boolean>;

const str = (s: Settings, k: string, d = '') => (typeof s[k] === 'string' ? (s[k] as string) : d);
const on = (s: Settings, k: string) => s[k] !== false;

export function TemplatePreview({ settings, shopName, compact = false, desktop = false }: { settings: Settings; shopName: string; compact?: boolean; desktop?: boolean }) {
  const primary = str(settings, 'primaryColor', '#1f5fbf');
  const accent = str(settings, 'accentColor', '#f59e0b');
  const font = str(settings, 'font', 'Inter');
  // One row per section: two cards on a phone, four on a computer.
  const count = Math.min(desktop ? 4 : 2, Number(settings.productsPerSection ?? 8) || 4);
  const sections = [on(settings, 'showCategories') ? 'Categories' : null, on(settings, 'showFeatured') ? 'Featured' : null, on(settings, 'showNewArrivals') ? 'New arrivals' : null].filter(Boolean) as string[];
  return (
    <div
      className={`site-preview${compact ? ' is-compact' : ''}${desktop ? ' is-desktop' : ''}`}
      style={{ ['--sp-primary' as string]: primary, ['--sp-accent' as string]: accent, fontFamily: `${font}, system-ui, sans-serif` }}
      aria-hidden
    >
      {str(settings, 'announcement') ? <div className="sp-announce">{str(settings, 'announcement')}</div> : null}
      <div className="sp-top">
        <span className="sp-logo">{shopName}</span>
        <span className="sp-cart">
          Cart <b>2</b>
        </span>
      </div>
      <div className="sp-hero">
        <strong>{str(settings, 'heroTitle') || shopName}</strong>
        {str(settings, 'heroSubtitle') ? <span>{str(settings, 'heroSubtitle')}</span> : null}
        <em>{str(settings, 'heroButton', 'Shop now') || 'Shop now'}</em>
      </div>
      {compact
        ? null
        : sections.map((title) => (
            <div key={title} className="sp-section">
              <span className="sp-section-title">{title}</span>
              {title === 'Categories' ? (
                <div className="sp-chips">
                  <i>Phones</i>
                  <i>Cases</i>
                  <i>Chargers</i>
                </div>
              ) : (
                <div className="sp-grid">
                  {Array.from({ length: count }, (_, i) => (
                    <div key={i} className="sp-card">
                      <span className="sp-img" />
                      <span className="sp-line" />
                      <span className="sp-price">LKR 4,500</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
      {compact ? null : str(settings, 'footerText') ? <div className="sp-footer">{str(settings, 'footerText')}</div> : null}
      {compact ? null : str(settings, 'whatsappNumber') ? <span className="sp-whatsapp">WhatsApp</span> : null}
      {compact || desktop ? null : (
        <div className="sp-bottom">
          <span>Home</span>
          <span>Search</span>
          <span>Cart</span>
          <span>Account</span>
        </div>
      )}
    </div>
  );
}
