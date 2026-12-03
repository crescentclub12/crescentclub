import React, { useCallback, useEffect } from 'react';
import { Boutique3D } from '../components/Boutique3D.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { useClub } from '../lib/authContext.tsx';
import { markBoutiqueIntroCompleted } from '../lib/introSession.ts';
import { useRouter } from '../lib/router.tsx';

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
    return (
      <CrescentBackdrop className="min-h-screen text-white flex items-center justify-center">
        <p className="text-xs uppercase tracking-[0.24em] text-[#888892]">
          ENTERING BOUTIQUE...
        </p>
      </CrescentBackdrop>
    );
  }

  if (isClosed || !canAccessStore) {
    return null;
  }

  return <Boutique3D onEnterStore={handleEnterStore} />;
}
