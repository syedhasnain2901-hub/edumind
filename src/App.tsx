import { type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ComingSoonModal } from './components/shared/ComingSoonModal';
import { ErrorBoundary } from './components/shared/ErrorBoundary';
import { ErrorBox } from './components/shared/ErrorBox';
import { Loader } from './components/shared/Loader';
import { OfflineBanner } from './components/shared/OfflineBanner';
import { ToastContainer } from './components/shared/Toast';
import { buildAppError } from './config/errorCodes';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { DashboardPage } from './pages/DashboardPage';
import { DebugPage } from './pages/DebugPage';
import { BoardResearchAdminPage } from './pages/BoardResearchAdminPage';
import { JourneyHomePage } from './pages/JourneyHomePage';
import { JourneyLevelPlayPage } from './pages/JourneyLevelPlayPage';
import { JourneySetupPage } from './pages/JourneySetupPage';
import { LandingPage } from './pages/LandingPage';
import { LoginSignupPage } from './pages/LoginSignupPage';
import { NotesMakerPage } from './pages/NotesMakerPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { ProgressInsightsPage } from './pages/ProgressInsightsPage';
import { QuickQuizPage } from './pages/QuickQuizPage';
import { QuizPage } from './pages/QuizPage';
import { RewardsPage } from './pages/RewardsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudyPlannerPage } from './pages/StudyPlannerPage';
import { UrduExplainerPage } from './pages/UrduExplainerPage';
import { AppStoreProvider } from './store/AppStoreContext';

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, authReady } = useAuth();
  if (!authReady) {
    return <Loader fullScreen label="Checking your study session..." />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function RequireOnboarded({ children }: { children: ReactNode }) {
  const { user, profile, profileLoaded, authReady } = useAuth();
  if (!authReady) {
    return <Loader fullScreen label="Checking your study session..." />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (profileLoaded && profile && !profile.onboardingCompleted) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

function OnboardingGate({ children }: { children: ReactNode }) {
  const { user, profile, profileLoaded, authReady } = useAuth();
  if (!authReady) {
    return <Loader fullScreen label="Checking your study session..." />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (profileLoaded && profile?.onboardingCompleted) {
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { user, profile, profileLoaded, authReady } = useAuth();
  if (!authReady) {
    return <Loader fullScreen label="Loading EduMind AI..." />;
  }
  if (user) {
    if (profileLoaded && profile && !profile.onboardingCompleted) {
      return <Navigate to="/onboarding" replace />;
    }
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, authReady, isAdmin } = useAuth();
  const { uiLanguage } = useLanguage();
  if (!authReady) {
    return <Loader fullScreen label="Verifying administrator access..." />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!isAdmin) {
    return (
      <div className="min-h-screen w-full bg-surface flex items-center justify-center p-lg">
        <div className="w-full max-w-xl">
          <ErrorBox
            error={buildAppError('ADMIN_ONLY', uiLanguage)}
            onRetry={() => window.location.assign('/dashboard')}
            retryLabel="Return to Dashboard"
          />
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <LanguageProvider>
      <ErrorBoundary>
        <AuthProvider>
          <AppStoreProvider>
            <BrowserRouter>
              <OfflineBanner />
              <ToastContainer />
              <ComingSoonModal />
              <Routes>
                {/* Public routes */}
                <Route path="/" element={<LandingPage />} />
                <Route
                  path="/login"
                  element={
                    <GuestOnly>
                      <LoginSignupPage />
                    </GuestOnly>
                  }
                />

                {/* Authenticated student routes */}
                <Route
                  path="/onboarding"
                  element={
                    <OnboardingGate>
                      <OnboardingPage />
                    </OnboardingGate>
                  }
                />
                <Route
                  path="/dashboard"
                  element={
                    <RequireOnboarded>
                      <DashboardPage />
                    </RequireOnboarded>
                  }
                />
                <Route
                  path="/notes"
                  element={
                    <RequireAuth>
                      <NotesMakerPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/materials"
                  element={
                    <RequireAuth>
                      <NotesMakerPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/quiz"
                  element={
                    <RequireAuth>
                      <QuizPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/urdu"
                  element={
                    <RequireAuth>
                      <UrduExplainerPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/planner"
                  element={
                    <RequireAuth>
                      <StudyPlannerPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/settings"
                  element={
                    <RequireAuth>
                      <SettingsPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/journey"
                  element={
                    <RequireAuth>
                      <JourneyHomePage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/journey/setup"
                  element={
                    <RequireAuth>
                      <JourneySetupPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/journey/play/:subject/:level"
                  element={
                    <RequireAuth>
                      <JourneyLevelPlayPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/quick-quiz"
                  element={
                    <RequireAuth>
                      <QuickQuizPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/rewards"
                  element={
                    <RequireAuth>
                      <RewardsPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/insights"
                  element={
                    <RequireAuth>
                      <ProgressInsightsPage />
                    </RequireAuth>
                  }
                />

                {/* Admin-only routes */}
                <Route
                  path="/debug"
                  element={
                    <RequireAdmin>
                      <DebugPage />
                    </RequireAdmin>
                  }
                />
                <Route
                  path="/admin/research"
                  element={
                    <RequireAuth>
                      <BoardResearchAdminPage />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/research"
                  element={
                    <RequireAuth>
                      <BoardResearchAdminPage />
                    </RequireAuth>
                  }
                />

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
          </AppStoreProvider>
        </AuthProvider>
      </ErrorBoundary>
    </LanguageProvider>
  );
}
