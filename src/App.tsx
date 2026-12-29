import { UpdateBanner } from "./components/ui";
import { Loader, Tooltip, UnstyledButton } from "@mantine/core";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon, type IconName } from "./components/Icon";
import { AccountDrawer, Accounts } from "./features/Accounts";
import { Attachments } from "./features/Attachments";
import { AiActivity } from "./features/AiActivity";
import { AppSettings } from "./features/AppSettings";
import { Groups } from "./features/Groups";
import { Dashboard } from "./features/Dashboard";
import { SetupScreen, UnlockScreen } from "./features/Gate";
import { Moderation } from "./features/Moderation";
import { Notices } from "./features/Notices";
import { Calls, Logs, Security } from "./features/Ops";
import { ServerSettings } from "./features/ServerSettings";
import { Stories } from "./features/Stories";
import { Bots } from "./features/Bots";
import { Usernames } from "./features/Usernames";
import { backend, USE_MOCK } from "./lib/api";
import { useAppearance } from "./lib/appearance";
import { useAutoLock } from "./lib/autoLock";
import { useAdminQuery, useStackedTableLabels } from "./lib/hooks";
import { useNewAccountAlert } from "./lib/newAccounts";
import { usePush } from "./lib/push";
import { useSession, type Page } from "./lib/session";

const NAV: { page: Page; icon: IconName }[] = [
  { page: "dashboard", icon: "dashboard" },
  { page: "moderation", icon: "flag" },
  { page: "accounts", icon: "users" },
  { page: "groups", icon: "group" },
  { page: "stories", icon: "camera" },
  { page: "attachments", icon: "file" },
  { page: "usernames", icon: "ban" },
  { page: "bots", icon: "bot" },
  { page: "notices", icon: "bell" },
  { page: "server", icon: "sliders" },
  { page: "security", icon: "shield" },
  { page: "calls", icon: "phone" },
  { page: "logs", icon: "list" },
  { page: "ai", icon: "plug" },
];

/** An item of the menu for something older servers do not have: there once the server answers `path`. */
function IfServerHas({ path, children }: { path: string; children: ReactNode }) {
  return useAdminQuery<unknown>(path).data ? children : null;
}

export function App() {
  const status = useSession((s) => s.status);
  const refresh = useSession((s) => s.refreshStatus);

  useAutoLock();
  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!status)
    return (
      <div className="gate">
        <Loader color="var(--accent)" />
      </div>
    );
  if (!status.has_key) return <SetupScreen />;
  if (!status.unlocked) return <UnlockScreen />;
  return <Shell />;
}

function Shell() {
  const { t } = useTranslation();
  const page = useSession((s) => s.page);
  const setPage = useSession((s) => s.setPage);
  const status = useSession((s) => s.status);
  const refresh = useSession((s) => s.refreshStatus);
  const scheme = useAppearance((s) => s.scheme);
  const setTheme = useAppearance((s) => s.setTheme);

  useStackedTableLabels();
  useNewAccountAlert();
  usePush();
  // Phones: the sidebar is a drawer opened from the top bar.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);
  const go = (p: Page) => {
    setPage(p);
    setNavOpen(false);
  };

  const lock = async () => {
    await backend.lock();
    await refresh();
  };

  const navItem = (p: Page, icon: IconName) => (
    <UnstyledButton key={p} className={`nav-item${page === p ? " active" : ""}`} onClick={() => go(p)} aria-current={page === p ? "page" : undefined}>
      <Icon name={icon} size={19} />
      <span>{t(`nav.${p}`)}</span>
    </UnstyledButton>
  );

  return (
    <div className={`shell${navOpen ? " nav-open" : ""}`}>
      <header className="topbar">
        <UnstyledButton className="icon-btn" onClick={() => setNavOpen(true)} aria-label={t("app.menu")} aria-expanded={navOpen} aria-controls="sidebar">
          <Icon name="menu" size={22} />
        </UnstyledButton>
        <img src="/icon.svg" alt="" width={28} height={28} style={{ borderRadius: 8 }} />
        <div className="topbar-title" title={status?.server_url}>
          {status?.server_url.replace(/^https?:\/\//, "")}
        </div>
        {USE_MOCK && <div className="mock-badge">{t("gate.mockShort")}</div>}
        <UnstyledButton className="icon-btn" onClick={() => void lock()} aria-label={t("app.lockNow")}>
          <Icon name="lock" size={20} />
        </UnstyledButton>
      </header>
      <div className="nav-backdrop" onClick={() => setNavOpen(false)} aria-hidden />
      <aside className="sidebar" id="sidebar">
        <div className="brand">
          <img src="/icon.svg" alt="" width={34} height={34} />
          <div className="brand-text">
            <div className="brand-name">Dialog Admin</div>
            <div className="brand-server" title={status?.server_url}>
              {status?.server_url.replace(/^https?:\/\//, "")}
            </div>
          </div>
          <UnstyledButton className="icon-btn nav-close" onClick={() => setNavOpen(false)} aria-label={t("common.close")}>
            <Icon name="x" size={20} />
          </UnstyledButton>
        </div>
        <nav className="nav">{NAV.filter((n) => n.page !== "ai" || status?.mcp_supported).map((n) =>
          n.page === "stories" ? (
            <IfServerHas key={`stories ${status?.server_url}`} path="/v1/admin/stories?days=1">
              {navItem(n.page, n.icon)}
            </IfServerHas>
          ) : (
            navItem(n.page, n.icon)
          ),
        )}</nav>
        <div className="nav-bottom">
          {navItem("settings", "gear")}
          <div className="nav-actions">
            <Tooltip label={t("app.toggleTheme")}>
              <UnstyledButton className="icon-btn" onClick={() => setTheme(scheme === "dark" ? "light" : "dark")} aria-label={t("app.toggleTheme")}>
                <Icon name={scheme === "dark" ? "sun" : "moon"} size={18} />
              </UnstyledButton>
            </Tooltip>
            <Tooltip label={t("app.lockNow")}>
              <UnstyledButton className="icon-btn" onClick={() => void lock()} aria-label={t("app.lockNow")}>
                <Icon name="lock" size={18} />
              </UnstyledButton>
            </Tooltip>
          </div>
          {USE_MOCK && <div className="mock-badge">{t("gate.mockShort")}</div>}
        </div>
      </aside>
      <main className="main">
        <div className="main-scroll">
          <UpdateBanner />
          {page === "dashboard" && <Dashboard />}
          {page === "moderation" && <Moderation />}
          {page === "accounts" && <Accounts />}
          {page === "stories" && <Stories />}
          {page === "attachments" && <Attachments />}
          {page === "usernames" && <Usernames />}
          {page === "groups" && <Groups />}
          {page === "bots" && <Bots />}
          {page === "notices" && <Notices />}
          {page === "server" && <ServerSettings />}
          {page === "security" && <Security />}
          {page === "calls" && <Calls />}
          {page === "logs" && <Logs />}
          {page === "ai" && <AiActivity />}
          {page === "settings" && <AppSettings />}
          <footer className="privacy">
            <Icon name="shield" size={15} />
            <span>{t(page === "moderation" ? "privacy.noticeReports" : "privacy.notice")}</span>
          </footer>
        </div>
      </main>
      <AccountDrawer />
    </div>
  );
}
