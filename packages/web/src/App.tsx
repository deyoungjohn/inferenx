import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShellLayout } from "./components/shell/AppShellLayout";
import { DocsPage } from "./pages/DocsPage";
import { ExplorerPage } from "./pages/ExplorerPage";
import { LandingPage } from "./pages/LandingPage";
import { AgentWalletPage } from "./pages/app/AgentWalletPage";
import { ChannelsPage } from "./pages/app/ChannelsPage";
import { ModelsPage } from "./pages/app/ModelsPage";
import { OverviewPage } from "./pages/app/OverviewPage";
import { PlaygroundPage } from "./pages/app/PlaygroundPage";
import { SettingsPage } from "./pages/app/SettingsPage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Expo.dev-inspired external pages */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/docs" element={<DocsPage />} />
        <Route path="/explorer" element={<ExplorerPage />} />

        {/* Temper AppShell-ported in-app routes */}
        <Route path="/app" element={<AppShellLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="playground" element={<PlaygroundPage />} />
          <Route path="channels" element={<ChannelsPage />} />
          <Route path="wallet" element={<AgentWalletPage />} />
          <Route path="models" element={<ModelsPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>

        {/* Convenience aliases */}
        <Route path="/dashboard" element={<Navigate to="/app" replace />} />
        <Route path="/playground" element={<Navigate to="/app/playground" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
