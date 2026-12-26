import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/cinzel/700.css';
import '@fontsource/press-start-2p/400.css';
import './styles.css';
import { AdviceProvider, ToastProvider } from './ui.tsx';
import { PreviewProvider } from './previews.tsx';
import { useLoadAppearance } from './appearance.ts';
import { ImageCatcher } from './imageCatcher.tsx';
import { useApi } from './api.ts';
import { Dashboard } from './pages/Dashboard.tsx';
import { CalendarPage } from './pages/Calendar.tsx';
import { Library } from './pages/Library.tsx';
import { ProductDetail } from './pages/ProductDetail.tsx';
import { Research } from './pages/Research.tsx';
import { Digest } from './pages/Digest.tsx';
import { Templates } from './pages/Templates.tsx';
import { Jobs } from './pages/Jobs.tsx';
import { QaPage } from './pages/Qa.tsx';
import { Batches, BatchReview } from './pages/Batches.tsx';
import { Rework } from './pages/Rework.tsx';
import { AiNotes } from './pages/AiNotes.tsx';
import { Listings } from './pages/Listings.tsx';
import { Publishing } from './pages/Publishing.tsx';
import { Analytics } from './pages/Analytics.tsx';
import { Settings } from './pages/Settings.tsx';
import { Packing } from './pages/Packing.tsx';
import { Imports } from './pages/Imports.tsx';
import { CatalogPage } from './pages/Catalog.tsx';
import { Arcade } from './arcade/Arcade.tsx';
import { MissionsPage, ScreenInstructions } from './pages/Missions.tsx';
import { Nav } from './nav.tsx';
import { PackReturnBar } from './packDraft.tsx';

function NotFound() {
  return <div className="page"><h1>Page not found</h1><p className="muted">That page does not exist. Use the menu on the left, or the ⌂ Dashboard button at the top of it.</p></div>;
}

function App() {
  useLoadAppearance();
  return (
    <BrowserRouter>
      <ToastProvider>
        <AdviceProvider>
        <PreviewProvider>
        <Routes>
          {/* The arcade has its own full-screen cabinet; everything else keeps the back-office layout. */}
          <Route path="/arcade/*" element={<Arcade />} />
          <Route path="*" element={<BackOffice />} />
        </Routes>
        {/* Drop a picture on any page, back office or arcade, to add it to the image library. */}
        <ImageCatcher />
        </PreviewProvider>
        </AdviceProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

function BackOffice() {
  return (
    <div className="shell">
      <Nav />
      <main className="main">
        <ScreenInstructions />
        <PackReturnBar />
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/library" element={<Library />} />
          <Route path="/imports" element={<Imports />} />
          <Route path="/products/:id" element={<ProductDetail />} />
          <Route path="/research" element={<Research />} />
          <Route path="/digest" element={<Digest />} />
          <Route path="/packing" element={<Packing />} />
          <Route path="/templates" element={<Templates />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/qa" element={<QaPage />} />
          <Route path="/batches" element={<Batches />} />
          <Route path="/batches/:id" element={<BatchReview />} />
          <Route path="/rework" element={<Rework />} />
          <Route path="/ai-notes" element={<AiNotes />} />
          <Route path="/listings" element={<Listings />} />
          <Route path="/publishing" element={<Publishing />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/missions" element={<MissionsPage />} />
          <Route path="/catalog" element={<CatalogPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
