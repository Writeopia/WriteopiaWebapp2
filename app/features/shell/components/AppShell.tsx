import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
} from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

import { t } from "~/core/i18n";
import { appPaths } from "~/features/menu/paths";
import {
  SHARED_SCREEN,
  SHARED_SCREEN_CONTENT,
  useIsSharedScreen,
  useSharedDirection,
} from "~/features/menu/sharedTransition";
import { FOCUS_SEARCH_EVENT } from "~/features/search/components/SearchScreen";
import { SettingsDialog } from "~/features/settings/components/SettingsDialog";

import { SIDE_MENU_MAX_WIDTH, SIDE_MENU_MIN_WIDTH, useShellStore } from "../store";
import { SideMenu } from "./SideMenu";

const KEYBOARD_STEP = 16;

/**
 * The frame of the app: the side menu and, next to it, the screen of the route. On a wide
 * screen the menu can be resized by its edge and hidden; on a narrow one it is a drawer.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const width = useShellStore((state) => state.width);
  const collapsed = useShellStore((state) => state.collapsed);
  const drawerOpen = useShellStore((state) => state.drawerOpen);
  const setDrawerOpen = useShellStore((state) => state.setDrawerOpen);
  // The screen a card opens grows out of that card.
  const sharedScreen = useIsSharedScreen();
  // Set before the browser takes its picture of the page, so the animation reads it.
  const sharedDirection = useSharedDirection();
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (sharedDirection) root.dataset.wrShared = sharedDirection;
    else delete root.dataset.wrShared;
  }, [sharedDirection]);

  // ⌘K / Ctrl+K goes to the search from anywhere in the app; on the search, it focuses the field.
  const onSearch = location.pathname === appPaths.search;
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
      if (event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (onSearch) window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT));
      else void navigate(appPaths.search);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, onSearch]);

  // Going somewhere from the drawer closes it.
  useEffect(() => setDrawerOpen(false), [location.pathname, setDrawerOpen]);

  const closeOverPage = (name: string) =>
    setSearchParams(
      (params) => {
        params.delete(name);
        return params;
      },
      { replace: true },
    );

  return (
    <div className="flex h-full">
      {!collapsed && (
        <aside className="relative hidden shrink-0 md:block" style={{ width }}>
          <SideMenu />
          <ResizeHandle />
        </aside>
      )}

      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            aria-label={t("closeSideMenu")}
            className="absolute inset-0 bg-black/40"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-[min(20rem,85vw)] shadow-xl">
            <SideMenu />
          </aside>
        </div>
      )}

      <main
        className="h-full min-w-0 flex-1 bg-global-bg"
        style={sharedScreen ? { viewTransitionName: SHARED_SCREEN } : undefined}
      >
        {/* Only the surface of the screen moves: what is on it fades where it is. */}
        <div
          className="h-full"
          style={sharedScreen ? { viewTransitionName: SHARED_SCREEN_CONTENT } : undefined}
        >
          {children}
        </div>
      </main>

      {searchParams.has("settings") && <SettingsDialog onClose={() => closeOverPage("settings")} />}
    </div>
  );
}

/** The right edge of the side menu: dragging it, or the arrow keys on it, change the width. */
function ResizeHandle() {
  const width = useShellStore((state) => state.width);
  const setWidth = useShellStore((state) => state.setWidth);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();

    const left = event.currentTarget.parentElement?.getBoundingClientRect().left ?? 0;
    const onMove = (move: globalThis.PointerEvent) => setWidth(move.clientX - left);
    const onUp = (up: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setWidth(up.clientX - left, true);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setWidth(width + (event.key === "ArrowRight" ? KEYBOARD_STEP : -KEYBOARD_STEP), true);
  };

  return (
    // A separator that can be focused and moved is a widget (a window splitter) in ARIA.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("resizeSideMenu")}
      aria-valuenow={width}
      aria-valuemin={SIDE_MENU_MIN_WIDTH}
      aria-valuemax={SIDE_MENU_MAX_WIDTH}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize hover:bg-accent/40 focus-visible:bg-accent/40"
    />
  );
}
