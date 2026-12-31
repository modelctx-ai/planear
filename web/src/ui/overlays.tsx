import { MenuDialog } from "./menu.tsx";
import { dismiss, useOverlays } from "./overlay.tsx";
import { Tips } from "./tips.tsx";

export function Overlays() {
  const { menu, dialog, aside, toasts } = useOverlays();
  return (
    <>
      {aside}
      {dialog}
      {menu && <MenuDialog key={menu.id} {...menu} />}
      <Tips />
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div key={t.id} className={t.error ? "toast error" : "toast"}>
            <button type="button" className="bare" onClick={() => dismiss(t.id)}>
              {t.text}
            </button>
            {t.actions.map(({ label, run }) => (
              <button
                key={label}
                type="button"
                className="quiet"
                onClick={() => {
                  dismiss(t.id);
                  run();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
