import { UpdateBanner } from "./components/ui";
import { Loader, Tooltip, UnstyledButton } from "@mantine/core";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Icon, type IconName } from "./components/Icon";
import { AccountDrawer, Accounts } from "./features/Accounts";
import { Attachments } from "./features/Attachments";
import { AppSettings } from "./features/AppSettings";
import { Dashboard } from "./features/Dashboard";
import { SetupScreen, UnlockScreen } from "./features/Gate";
import { Moderation } from "./features/Moderation";
import { Notices } from "./features/Notices";
import { Calls, Logs, Security } from "./features/Ops";
import { ServerSettings } from "./features/ServerSettings";
import { Bots } from "./features/Bots";
import { Usernames } from "./features/Usernames";
import { backend, USE_MOCK } from "./lib/api";
import { useAppearance } from "./lib/appearance";
import { useSession, type Page } from "./lib/session";

const NAV: { page: Page; icon: IconName }[] = [
  { page: "dashboard", icon: "dashboard" },
  { page: "moderation", icon: "flag" },
  { page: "accounts", icon: "users" },
  { page: "attachments", icon: "file" },
  { page: "usernames", icon: "ban" },
  { page: "bots", icon: "bot" },
  { page: "notices", icon: "bell" },
  { page: "server", icon: "sliders" },
  { page: "security", icon: "shield" },
  { page: "calls", icon: "phone" },
  { page: "logs", icon: "list" },
];

export function App() {
  const status = useSession((s) => s.status);
  const refresh = useSession((s) => s.refreshStatus);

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

  const lock = async () => {
    await backend.lock();
    await refresh();
  };

  const navItem = (p: Page, icon: IconName) => (
    <UnstyledButton key={p} className={`nav-item${page === p ? " active" : ""}`} onClick={() => setPage(p)} aria-current={page === p ? "page" : undefined}>
      <Icon name={icon} size={19} />
      <span>{t(`nav.${p}`)}</span>
    </UnstyledButton>
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src="/icon.svg" alt="" width={34} height={34} />
          <div style={{ minWidth: 0 }}>
            <div className="brand-name">Dialog Admin</div>
            <div className="brand-server" title={status?.server_url}>
              {status?.server_url.replace(/^https?:\/\//, "")}
            </div>
          </div>
        </div>
        <nav className="nav">{NAV.map((n) => navItem(n.page, n.icon))}</nav>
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
          {page === "attachments" && <Attachments />}
          {page === "usernames" && <Usernames />}
          {page === "bots" && <Bots />}
          {page === "notices" && <Notices />}
          {page === "server" && <ServerSettings />}
          {page === "security" && <Security />}
          {page === "calls" && <Calls />}
          {page === "logs" && <Logs />}
          {page === "settings" && <AppSettings />}
          <footer className="privacy">
            <Icon name="shield" size={15} />
            <span>{t("privacy.notice")}</span>
          </footer>
        </div>
      </main>
      <AccountDrawer />
    </div>
  );
}
