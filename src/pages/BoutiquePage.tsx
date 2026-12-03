import React, { Suspense, lazy, useCallback, useEffect } from 'react';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { useClub } from '../lib/authContext.tsx';
import { markBoutiqueIntroCompleted } from '../lib/introSession.ts';
import { useRouter } from '../lib/router.tsx';

const Boutique3D = lazy(() =>
  import('../components/Boutique3D.tsx').then((m) => ({ default: m.Boutique3D }))
);

function BoutiqueLoadingShell() {
  return (
    <CrescentBackdrop className="min-h-[100dvh] text-white flex items-center justify-center">
      <p className="text-xs uppercase tracking-[0.24em] text-[#888892]">
        ENTERING BOUTIQUE...
      </p>
    </CrescentBackdrop>
  );
}

export function BoutiquePage() {
  const {
    state,
    adminStatus,
    ownerStatus,
    authInitialized,
    clubStateLoaded,
    canAccessStore,
  } = useClub();
  const { navigate } = useRouter();

  const ready = authInitialized && clubStateLoaded;
  const isClosed =
    state.settings.storeOpen === false &&
    !adminStatus.authenticated &&
    !ownerStatus.authenticated;

  useEffect(() => {
    if (!ready) return;
    if (isClosed) {
      navigate('/closed', { replace: true });
      return;
    }
    if (!canAccessStore) {
      navigate('/', { replace: true });
    }
  }, [canAccessStore, isClosed, navigate, ready]);

  const handleEnterStore = useCallback(() => {
    markBoutiqueIntroCompleted();
    navigate('/store', { replace: true });
  }, [navigate]);

  if (!ready) {
    return <BoutiqueLoadingShell />;
  }

  if (isClosed || !canAccessStore) {
    return null;
  }

  return (
    <Suspense fallback={<BoutiqueLoadingShell />}>
      <Boutique3D onEnterStore={handleEnterStore} />
    </Suspense>
  );
}
