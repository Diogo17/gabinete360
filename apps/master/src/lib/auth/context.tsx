"use client";

import React, { createContext, useContext, useState, useCallback } from "react";
import { adminSignOut } from "./actions";

export interface MasterSessionAdmin {
  id: string;
  auth_user_id: string;
  display_name: string;
  email: string;
  status: string;
  last_login_at?: string | null;
  roleKeys?: string[];
  primaryRole?: string;
  permissions?: string[];
}

export interface MasterShellStats {
  tenantsCount: number;
  orgsCount: number;
  activeAdminsCount: number;
  activeJobsCount: number;
  openIncidentsCount: number;
  pendingJitCount: number;
}

export interface MasterAdminContextValue {
  admin: MasterSessionAdmin | null;
  mfaVerified: boolean;
  shellStats: MasterShellStats | null;
  isLoading: boolean;
  setAdmin: (admin: MasterSessionAdmin | null) => void;
  setMfaVerified: (verified: boolean) => void;
  setShellStats: (stats: MasterShellStats | null) => void;
  signOut: () => Promise<void>;
}

const MasterAdminContext = createContext<MasterAdminContextValue | undefined>(undefined);

export interface MasterAdminProviderProps {
  children: React.ReactNode;
  initialAdmin?: MasterSessionAdmin | null;
  initialMfaVerified?: boolean;
  initialShellStats?: MasterShellStats | null;
}

export function MasterAdminProvider({
  children,
  initialAdmin = null,
  initialMfaVerified = false,
  initialShellStats = null,
}: MasterAdminProviderProps) {
  const [admin, setAdmin] = useState<MasterSessionAdmin | null>(initialAdmin);
  const [mfaVerified, setMfaVerified] = useState<boolean>(initialMfaVerified);
  const [shellStats, setShellStats] = useState<MasterShellStats | null>(initialShellStats);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const signOut = useCallback(async () => {
    setIsLoading(true);
    try {
      if (typeof window !== "undefined") {
        sessionStorage.removeItem("gabinete360_superuser_panel_choice");
      }
      await adminSignOut();
    } catch {
      window.location.href = "/master/login";
    } finally {
      setIsLoading(false);
    }
  }, []);

  const value: MasterAdminContextValue = {
    admin,
    mfaVerified,
    shellStats,
    isLoading,
    setAdmin,
    setMfaVerified,
    setShellStats,
    signOut,
  };

  return (
    <MasterAdminContext.Provider value={value}>
      {children}
    </MasterAdminContext.Provider>
  );
}

export function useMasterAdmin(): MasterAdminContextValue {
  const context = useContext(MasterAdminContext);
  if (!context) {
    throw new Error("useMasterAdmin must be used within a MasterAdminProvider");
  }
  return context;
}
