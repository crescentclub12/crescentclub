import React, { useEffect } from 'react';
import { Boutique3D } from '../components/Boutique3D.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';

export function BoutiquePage() {
  const { state, adminStatus, ownerStatus, authInitialized, canAccessStore } = useClub();
  const { navigate } = useRouter();

  const isClosed =
    state.settings.storeOpen === false &&
    !adminStatus.authenticated &&
    !ownerStatus.authenticated;

  useEffect(() => {
    if (!authInitialized) return;
    if (isClosed) {
      navigate('/closed', { replace: true });
      return;
    }
    if (!canAccessStore) {
      navigate('/', { replace: true });
    }
  }, [authInitialized, canAccessStore, isClosed, navigate]);

  if (!authInitialized) {
    return (
      <CrescentBackdrop className="min-h-screen text-white flex items-center justify-center">
        <p className="text-xs uppercase tracking-[0.24em] text-[#888892]">
          VERIFYING ACCESS...
        </p>
      </CrescentBackdrop>
    );
  }

  if (isClosed || !canAccessStore) {
    return null;
  }

  return <Boutique3D onEnterStore={() => navigate('/store')} />;
}
