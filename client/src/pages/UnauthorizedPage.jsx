import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { getHomePathForRole, useAuth } from '../context/AuthContext.jsx';

export function UnauthorizedPage() {
  const { user } = useAuth();
  const returnPath = user ? getHomePathForRole(user.role) : '/login';

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F6F7FB] p-6">
      <div className="bg-white border border-[#E5E7EF] shadow-[var(--nexus-shadow-md)] rounded-2xl max-w-md w-full p-8 text-center">
        <div className="w-12 h-12 rounded-2xl bg-red-50 border border-red-200 text-[#DC2626] flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-bold text-[#0F172A] tracking-tight mb-2">Access Restricted</h1>
        <p className="nexus-secondary mb-6">
          Your current role ({user?.role || 'Guest'}) does not have permission to view this page.
        </p>
        <Link
          to={returnPath}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#4F46E5] hover:bg-[#4338CA] text-white text-sm font-semibold rounded-xl transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Return to Authorized Workspace
        </Link>
      </div>
    </div>
  );
}
