import React, { useEffect, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { PrivyProvider, usePrivy, useWallets } from '@privy-io/react-auth';
import { base, polygon, arbitrum, optimism, mainnet } from 'viem/chains';
import axios from 'axios';

// Get config from window (injected by server) or fallback to empty
const PRIVY_APP_ID = (window as any).PRIVY_APP_ID || '';
const BLOQZ_API_URL = (window as any).BLOQZ_API_URL || 'http://localhost:5001';

// Helper function to get the server base URL from the script tag that loaded this widget
function getServerBaseUrl(): string {
  // First, try to get from window (injected by server)
  if ((window as any).BASE_URL) {
    return (window as any).BASE_URL;
  }
  
  // Try to extract from the script tag that loaded this module
  try {
    const scripts = document.querySelectorAll('script[type="module"]');
    for (const script of Array.from(scripts)) {
      const src = (script as HTMLScriptElement).src;
      if (src && src.includes('/assets/auth-widget.js')) {
        // Extract base URL: https://example.com/assets/auth-widget.js -> https://example.com
        const url = new URL(src);
        return `${url.protocol}//${url.host}`;
      }
    }
  } catch (e) {
    console.warn('[AuthWidget] Could not extract base URL from script tag:', e);
  }
  
  // Fallback: try to extract from BLOQZ_API_URL
  if (BLOQZ_API_URL) {
    try {
      const url = new URL(BLOQZ_API_URL);
      return `${url.protocol}//${url.host}`;
    } catch (e) {
      // If BLOQZ_API_URL is not a full URL, try to construct it
      const cleaned = BLOQZ_API_URL.replace('/api', '').replace(/\/$/, '');
      if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
        return cleaned;
      }
    }
  }
  
  // Last resort: return empty string (will use relative paths)
  return '';
}

interface AuthState {
  isAuthenticated: boolean;
  token: string | null;
  user: any | null;
}

function AuthWidgetContent() {
  const { ready, authenticated, user, login, logout } = usePrivy();
  const { wallets } = useWallets();
  const [authState, setAuthState] = useState<AuthState>({
    isAuthenticated: false,
    token: null,
    user: null,
  });
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Rotating example messages (from bloqzweb ChatInput)
  // MUST be at top level - cannot be conditional
  const exampleMessages = [
    "Ask BLOQZ to trade, send, or analyze...",
    "Swap tokens across chains with BLOQZ...",
    "Bridge assets to Polygon, Arbitrum, or Base...",
    "Stake ETH or SOL for rewards...",
    "Check your portfolio balance...",
    "Send crypto to any address...",
    "Get market insights and analytics...",
    "Set up automated trading strategies...",
    "Track your transaction history...",
    "Manage your DeFi positions...",
    "Get price alerts for your tokens...",
    "Analyze gas fees and optimize...",
  ];
  const [exampleIndex, setExampleIndex] = useState(0);

  // Rotate examples every 3 seconds (only when authenticated)
  useEffect(() => {
    if (!authState.isAuthenticated) return;
    
    const interval = setInterval(() => {
      setExampleIndex((prev) => (prev + 1) % exampleMessages.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [authState.isAuthenticated, exampleMessages.length]);

  // Debug logging
  useEffect(() => {
    console.log('[AuthWidget] Component mounted');
    console.log('[AuthWidget] location', window.location.href);
    console.log('[AuthWidget] PRIVY_APP_ID', PRIVY_APP_ID ? `${PRIVY_APP_ID.substring(0, 10)}...` : 'MISSING');
    console.log('[AuthWidget] BLOQZ_API_URL', BLOQZ_API_URL);
    console.log('[AuthWidget] BASE_URL (window)', (window as any).BASE_URL);
    console.log('[AuthWidget] Server Base URL (extracted)', getServerBaseUrl());
  }, []);

  // Listen for postMessage from external login window and poll localStorage
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      // Accept messages from our backend origin (be flexible with origin matching)
      const backendUrl = BLOQZ_API_URL.replace('/api', '').replace(/\/$/, '');
      const backendHost = backendUrl.split('://')[1]?.split('/')[0] || '';
      const isFromBackend = backendHost && event.origin.includes(backendHost);
      const isFromPrivy = event.origin.includes('privy.io');
      
      // Only process messages from our backend or Privy
      if (!isFromBackend && !isFromPrivy) {
        return;
      }
      
      console.log('[AuthWidget] Received postMessage from:', event.origin, event.data);
      
      if (event.data?.type === 'BLOQZ_AUTH_SUCCESS') {
        console.log('[AuthWidget] Auth success message received from external window');
        const { token, user: backendUser } = event.data;
        
        if (token && backendUser) {
          // Store auth data
          setAuthState({
            isAuthenticated: true,
            token,
            user: backendUser,
          });
          
          (window as any).__BLOQZ_AUTH_TOKEN__ = token;
          (window as any).__BLOQZ_USER__ = backendUser;
          
          // Update widget state (safely check if method exists)
          const openai = (window as any).openai;
          if (openai && typeof openai.setWidgetState === 'function') {
            try {
              openai.setWidgetState({
                authenticated: true,
                userId: backendUser.id,
                token: token.substring(0, 20) + '...', // Don't store full token in widget state
              });
            } catch (e) {
              console.warn('[AuthWidget] Could not set widget state:', e);
            }
          }
          
          setIsConnecting(false);
          console.log('[AuthWidget] Authentication complete from external window');
        }
      }
    };
    
    window.addEventListener('message', handleMessage);
    
    // Also poll localStorage for auth data (fallback if postMessage doesn't work)
    const pollInterval = setInterval(() => {
      try {
        const authDataStr = localStorage.getItem('bloqz_widget_auth');
        if (authDataStr) {
          const authData = JSON.parse(authDataStr);
          // Only use if recent (within 5 minutes)
          if (authData.timestamp && Date.now() - authData.timestamp < 5 * 60 * 1000) {
            if (authData.token && authData.user && !authState.isAuthenticated) {
              console.log('[AuthWidget] Found auth data in localStorage');
              setAuthState({
                isAuthenticated: true,
                token: authData.token,
                user: authData.user,
              });
              
              (window as any).__BLOQZ_AUTH_TOKEN__ = authData.token;
              (window as any).__BLOQZ_USER__ = authData.user;
              
              setIsConnecting(false);
              // Clear the stored data after using it
              localStorage.removeItem('bloqz_widget_auth');
            }
          } else {
            // Stale data, remove it
            localStorage.removeItem('bloqz_widget_auth');
          }
        }
      } catch (err) {
        console.error('[AuthWidget] Error reading localStorage:', err);
      }
    }, 1000);
    
    return () => {
      window.removeEventListener('message', handleMessage);
      clearInterval(pollInterval);
    };
  }, [authState.isAuthenticated]);



  // Auto-trigger Privy login when ready and not authenticated
  // MUST be before any conditional returns to follow Rules of Hooks
  useEffect(() => {
    if (ready && !authenticated && !isConnecting) {
      console.log('[AuthWidget] Auto-triggering Privy login...');
      setIsConnecting(true);
      try {
        login();
      } catch (e: any) {
        console.error('[AuthWidget] Auto-login error:', e);
        setError(e?.message || 'Failed to open Privy');
        setIsConnecting(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, authenticated, isConnecting]);

  // Authenticate with backend when Privy user is available
  useEffect(() => {
    const authenticateBackend = async () => {
      console.log('[AuthWidget] Auth effect triggered:', { ready, authenticated, hasUser: !!user });
      
      if (!ready) {
        console.log('[AuthWidget] Privy not ready yet');
        return;
      }
      
      if (!authenticated || !user) {
        console.log('[AuthWidget] User not authenticated, clearing state');
        setAuthState({ isAuthenticated: false, token: null, user: null });
        return;
      }

      if (authState.isAuthenticated && authState.token) {
        console.log('[AuthWidget] Already authenticated, skipping');
        return; // Already authenticated
      }

      try {
        setIsConnecting(true);
        setError(null);

        // Helper function to extract wallet accounts from both sources
        const getWalletAccounts = () => {
          // Check wallets hook first (most reliable)
          const walletsFromHook = wallets
            .filter((wallet: any) => wallet.address)
            .map((wallet: any) => ({
              type: 'wallet',
              address: wallet.address?.toLowerCase(),
              chain_id: wallet.chainId || wallet.chain_id,
              chain_type: wallet.chainType || wallet.chain_type,
              connector_type: wallet.connectorType || wallet.connector_type,
              wallet_client_type: wallet.walletClientType || wallet.wallet_client_type,
              verified_at: (wallet.verifiedAt || wallet.verified_at) 
                ? new Date(wallet.verifiedAt || wallet.verified_at).getTime() 
                : undefined,
            }));

          // Also check user.linkedAccounts for embedded wallets (they might appear there first)
          const walletsFromLinkedAccounts = (user.linkedAccounts || [])
            .filter((acc: any) => acc.type === 'wallet' && acc.address)
            .map((acc: any) => ({
              type: 'wallet',
              address: acc.address?.toLowerCase(),
              chain_id: acc.chainId || acc.chain_id,
              chain_type: acc.chainType || acc.chain_type,
              connector_type: acc.connectorType || acc.connector_type,
              wallet_client_type: acc.walletClientType || acc.wallet_client_type,
              verified_at: (acc.verifiedAt || acc.verified_at)
                ? new Date(acc.verifiedAt || acc.verified_at).getTime()
                : undefined,
            }));

          // Combine and deduplicate by address
          const allWallets = [...walletsFromHook, ...walletsFromLinkedAccounts];
          const uniqueWallets = allWallets.filter((wallet, index, self) =>
            index === self.findIndex((w) => w.address === wallet.address)
          );

          return uniqueWallets;
        };

        // Wait for embedded wallets to be created (if user logged in with email/social)
        // Privy creates embedded wallets asynchronously after login
        let walletAccounts = getWalletAccounts();
        
        if (walletAccounts.length === 0) {
          console.log('[AuthWidget] No wallets yet, waiting for embedded wallet creation...');
          // Wait up to 5 seconds for wallets to appear
          let waitCount = 0;
          while (walletAccounts.length === 0 && waitCount < 50) {
            await new Promise(resolve => setTimeout(resolve, 100));
            waitCount++;
            // Re-check wallets (they might have been updated)
            walletAccounts = getWalletAccounts();
            if (walletAccounts.length > 0) {
              console.log('[AuthWidget] Wallets appeared after waiting', waitCount * 100, 'ms');
              break;
            }
          }
          
          if (walletAccounts.length === 0) {
            console.error('[AuthWidget] Still no wallets after waiting 5 seconds');
            console.error('[AuthWidget] Wallets hook:', wallets);
            console.error('[AuthWidget] User linkedAccounts:', user.linkedAccounts);
            throw new Error('No wallet accounts found. Embedded wallets may still be creating. Please try again in a moment.');
          }
        }

        // Backend requires at least one wallet
        if (walletAccounts.length === 0) {
          console.error('[AuthWidget] No wallet accounts available');
          throw new Error('No wallet accounts found. Please ensure your wallet is connected.');
        }

        // Get email if available
        const emailAccount = user.linkedAccounts?.find(
          (acc: any) => acc.type === 'email'
        ) as any;

        const privyUser = {
          id: user.id,
          created_at: user.createdAt ? new Date(user.createdAt).getTime() : Date.now(),
          has_accepted_terms: user.hasAcceptedTerms || false,
          is_guest: user.isGuest || false,
          linked_accounts: [
            ...(emailAccount && (emailAccount.address || emailAccount.email)
              ? [
                  {
                    type: 'email',
                    address: emailAccount.address || emailAccount.email,
                    verified_at: (emailAccount.verifiedAt || emailAccount.verified_at)
                      ? new Date(emailAccount.verifiedAt || emailAccount.verified_at).getTime()
                      : undefined,
                  },
                ]
              : []),
            ...walletAccounts,
          ],
          mfa_methods: user.mfaMethods || [],
        };

        console.log('[AuthWidget] Sending privy-auth request:', {
          privyUserId: privyUser.id,
          walletCount: walletAccounts.length,
          walletAddresses: walletAccounts.map((w: any) => w.address),
          hasEmail: !!emailAccount,
        });

        // Call backend privy-auth endpoint
        const response = await axios.post(`${BLOQZ_API_URL}/api/users/privy-auth`, {
          privyUser,
        });

        if (response.data && response.data.token && response.data.user) {
          const token = response.data.token;
          const backendUser = response.data.user;

          // Store token in widget state (will be available to ChatGPT via window.openai)
          setAuthState({
            isAuthenticated: true,
            token,
            user: backendUser,
          });

          // Store token globally so API client can use it (for browser/widget context)
          (window as any).__BLOQZ_AUTH_TOKEN__ = token;
          (window as any).__BLOQZ_USER__ = backendUser;
          
          // Also store in cookie so MCP server can access it (server-side)
          // The cookie will be sent with all requests to the MCP server
          document.cookie = `bloqz_auth_token=${token}; path=/; max-age=${7 * 24 * 60 * 60}; SameSite=None; Secure`;
          console.log('[AuthWidget] ✅ Auth token stored in cookie for MCP server access');
          
          // Register token with MCP server via special endpoint
          // This allows the MCP server to retrieve the token even when cookies don't work (cross-origin)
          try {
            const serverBaseUrl = getServerBaseUrl();
            const registerUrl = `${serverBaseUrl}/api/auth-token`;
            
            console.log('[AuthWidget] 🔍 Attempting to register token with MCP server:', {
              serverBaseUrl,
              registerUrl,
              hasToken: !!token,
            });
            
            // Register token with multiple keys for lookup:
            // 1. User ID (from Privy/backend) - most reliable
            // 2. ChatGPT session ID (if available from window.openai)
            const openai = (window as any).openai;
            const chatGptSessionId = 
              (window as any).CHATGPT_SUBJECT ||
              (window as any).CHATGPT_SESSION ||
              openai?.subject ||
              openai?.sessionId ||
              (openai?._meta as any)?.subject ||
              null;
            const userId = backendUser.id;
            
            console.log('[AuthWidget] 🔍 Token registration:', {
              hasOpenai: !!openai,
              chatGptSessionId,
              userId,
            });
            
            // Register with user ID as primary key (most reliable)
            const registerResponse = await axios.post(registerUrl, {
              token,
              sessionId: userId, // Use user ID as the cache key
              userId, // Also include for reference
              chatGptSessionId, // Include ChatGPT session if available
            }, {
              headers: {
                'Content-Type': 'application/json',
              },
            });
            
            if (registerResponse.data?.success) {
              console.log('[AuthWidget] ✅ Auth token registered with MCP server:', {
                success: registerResponse.data.success,
                sessionId: registerResponse.data.sessionId,
              });
            } else {
              console.warn('[AuthWidget] ⚠️ Token registration returned non-success:', registerResponse.data);
            }
          } catch (error: any) {
            // Non-critical - token registration failed, but cookie might still work
            console.error('[AuthWidget] ❌ Could not register token with MCP server:', {
              message: error.message,
              response: error.response?.data,
              status: error.response?.status,
              url: error.config?.url,
            });
          }

          // Create or get default chat session for ChatGPT
          try {
            console.log('[AuthWidget] Creating/getting default chat session...');
            const authHeaders = { Authorization: `Bearer ${token}` };
            
            // First, try to get existing sessions
            const sessionsResponse = await axios.get(`${BLOQZ_API_URL}/api/chat/sessions`, {
              headers: authHeaders,
              params: { page: 1, limit: 1 },
            });
            
            let sessionId: string | null = null;
            
            if (sessionsResponse.data?.sessions && sessionsResponse.data.sessions.length > 0) {
              // Use the most recent session
              sessionId = sessionsResponse.data.sessions[0].id;
              console.log('[AuthWidget] Found existing session:', sessionId);
            } else {
              // Create a new default session for ChatGPT
              const createResponse = await axios.post(
                `${BLOQZ_API_URL}/api/chat/sessions`,
                {
                  title: 'ChatGPT Chat',
                  metadata: { source: 'chatgpt', createdAt: new Date().toISOString() },
                },
                { headers: authHeaders }
              );
              
              if (createResponse.data?.session?.id) {
                sessionId = createResponse.data.session.id;
                console.log('[AuthWidget] Created new default session:', sessionId);
              } else if (createResponse.data?.id) {
                sessionId = createResponse.data.id;
                console.log('[AuthWidget] Created new default session (alt format):', sessionId);
              }
            }
            
            if (sessionId) {
              // Store sessionId globally for API client and MCP server
              (window as any).__BLOQZ_SESSION_ID__ = sessionId;
              
              // Also store in localStorage as backup
              try {
                localStorage.setItem('bloqz_session_id', sessionId);
              } catch (e) {
                console.warn('[AuthWidget] Could not store sessionId in localStorage:', e);
              }
              
              console.log('[AuthWidget] Default session ready:', sessionId);
            } else {
              console.warn('[AuthWidget] Could not get or create default session');
            }
          } catch (sessionError: any) {
            // Non-fatal: session will be created on first message if needed
            console.warn('[AuthWidget] Error creating/getting default session (non-fatal):', sessionError);
          }

          // Notify parent/chatgpt that auth is complete (safely check if method exists)
          // Store token in widget state - this makes it available to ChatGPT and persists across renders
          const openai = (window as any).openai;
          if (openai && typeof openai.setWidgetState === 'function') {
            try {
              openai.setWidgetState({
                authenticated: true,
                userId: backendUser.id,
                walletAddresses: walletAccounts.map((w: any) => w.address),
                authToken: token, // Store token in widget state (visible to model, can be used in tool calls)
              });
              console.log('[AuthWidget] ✅ Token stored in widget state');
            } catch (e) {
              console.warn('[AuthWidget] Could not set widget state:', e);
            }
          }

          console.log('[AuthWidget] Authentication successful:', {
            userId: backendUser.id,
            wallets: walletAccounts.length,
          });
        } else {
          throw new Error('Invalid response from backend');
        }
      } catch (err: any) {
        console.error('[AuthWidget] Authentication error:', err);
        console.error('[AuthWidget] Error details:', {
          message: err.message,
          status: err.response?.status,
          statusText: err.response?.statusText,
          data: err.response?.data,
          requestData: err.config?.data,
        });
        setError(err.response?.data?.message || err.message || 'Authentication failed');
        setAuthState({ isAuthenticated: false, token: null, user: null });
      } finally {
        setIsConnecting(false);
      }
    };

    authenticateBackend();
  }, [ready, authenticated, user, wallets, authState.isAuthenticated]);

  // All hooks must be called before any conditional returns
  if (!ready) {
    return (
      <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ textAlign: 'center', color: '#666' }}>Initializing...</div>
      </div>
    );
  }

  if (!authenticated) {
    // Show minimal loading state while Privy modal is opening
    return (
      <div style={{ 
        padding: '0', 
        fontFamily: 'system-ui, sans-serif',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '400px',
      }}>
        <div style={{ textAlign: 'center', color: '#666', fontSize: '14px' }}>
          {!ready ? 'Initializing Privy...' : 'Opening login...'}
        </div>
      </div>
    );
  }

  if (isConnecting) {
    return (
      <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
        <div
          style={{
            background: '#f6f8fb',
            borderRadius: '12px',
            padding: '24px',
            border: '1px solid #e1e8ed',
            textAlign: 'center',
          }}
        >
          <div style={{ color: '#666', fontSize: '14px' }}>Authenticating with Bloqz...</div>
        </div>
      </div>
    );
  }

  if (authState.isAuthenticated && authState.user) {
    const walletAddresses = wallets.map((w) => w.address);
    const primaryWallet = walletAddresses[0];

    return (
      <div style={{ 
        padding: '0', 
        fontFamily: 'system-ui, -apple-system, sans-serif',
        height: '100%',
        minHeight: '400px',
        background: 'linear-gradient(135deg, #0b0f19 0%, #18122B 100%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        overflow: 'hidden',
      }}>
        {/* Animated background gradient */}
        <div style={{
          position: 'absolute',
          top: '-50%',
          left: '-50%',
          width: '200%',
          height: '200%',
          background: 'radial-gradient(circle, rgba(162,89,255,0.15) 0%, transparent 70%)',
          animation: 'pulse 4s ease-in-out infinite',
        }} />
        
        <style>{`
          @keyframes pulse {
            0%, 100% { opacity: 0.3; transform: scale(1); }
            50% { opacity: 0.5; transform: scale(1.1); }
          }
          @keyframes fadeInUp {
            from { opacity: 0; transform: translateY(20px); }
            to { opacity: 1; transform: translateY(0); }
          }
          @keyframes checkmark {
            0% { transform: scale(0); }
            50% { transform: scale(1.2); }
            100% { transform: scale(1); }
          }
          @keyframes fadeInOut {
            0%, 100% { opacity: 0.3; }
            50% { opacity: 1; }
          }
          @keyframes slideIn {
            from { opacity: 0; transform: translateY(10px); }
            to { opacity: 1; transform: translateY(0); }
          }
          @keyframes blink {
            0%, 50% { opacity: 1; }
            51%, 100% { opacity: 0; }
          }
          @keyframes chainPulse {
            0%, 100% { opacity: 0; transform: scale(1); }
            50% { opacity: 0.6; transform: scale(1.1); }
          }
        `}</style>

        <div style={{
          position: 'relative',
          zIndex: 1,
          textAlign: 'center',
          padding: '32px 24px',
          maxWidth: '100%',
          width: '100%',
          animation: 'fadeInUp 0.6s ease-out',
        }}>
          {/* Success Checkmark */}
          <div style={{
            width: '80px',
            height: '80px',
            margin: '0 auto 24px',
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #a259ff 0%, #6366f1 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 8px 32px rgba(162, 89, 255, 0.4)',
            animation: 'checkmark 0.6s ease-out',
          }}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
          </div>

          {/* Bloqz Logo */}
          <div style={{
            marginBottom: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
          }}>
            <div style={{
              width: '48px',
              height: '48px',
              borderRadius: '12px',
              background: 'linear-gradient(135deg, #a259ff 0%, #6366f1 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 16px rgba(162, 89, 255, 0.3)',
              position: 'relative',
              overflow: 'hidden',
            }}>
              <img 
                src={(() => {
                  const baseUrl = getServerBaseUrl();
                  return baseUrl ? `${baseUrl}/assets/images/bloqz_logo.png` : '/assets/images/bloqz_logo.png';
                })()}
                alt="Bloqz Logo"
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'contain',
                  padding: '8px',
                }}
                onError={(e) => {
                  // Fallback if logo fails to load - show B letter
                  const img = e.target as HTMLImageElement;
                  img.style.display = 'none';
                  const parent = img.parentElement;
                  if (parent && !parent.querySelector('.fallback-logo')) {
                    const fallback = document.createElement('div');
                    fallback.className = 'fallback-logo';
                    fallback.style.cssText = 'position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;';
                    fallback.innerHTML = '<span style="color: white; font-size: 28px; font-weight: bold;">B</span>';
                    parent.appendChild(fallback);
                  }
                }}
                crossOrigin="anonymous"
              />
            </div>
            <h1 style={{
              margin: 0,
              fontSize: '32px',
              fontWeight: '800',
              background: 'linear-gradient(135deg, #ffffff 0%, #a259ff 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              backgroundClip: 'text',
              letterSpacing: '-0.5px',
            }}>
              BLOQZ
            </h1>
          </div>

          {/* Success Message */}
          <h2 style={{
            margin: '0 0 8px 0',
            fontSize: '22px',
            fontWeight: '600',
            color: '#ffffff',
          }}>
            Wallet Connected! 🎉
          </h2>
          <p style={{
            margin: '0 0 40px 0',
            fontSize: '14px',
            color: '#a0a0a0',
            lineHeight: '1.5',
          }}>
            You're all set to use Bloqz with ChatGPT
          </p>

          {/* Rotating Example Messages - Typing Input Box Style */}
          <div style={{
            background: 'rgba(20, 16, 25, 0.6)',
            borderRadius: '24px',
            border: '1px solid rgba(162, 89, 255, 0.3)',
            backdropFilter: 'blur(24px)',
            position: 'relative',
            maxWidth: '360px',
            margin: '0 auto 28px',
            boxShadow: '0 0 20px rgba(162, 89, 255, 0.2), inset 0 0 20px rgba(162, 89, 255, 0.1)',
            height: '40px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            padding: '0 12px',
          }}>
            {/* Glowing border effect */}
            <div style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '24px',
              border: '1px solid rgba(162, 89, 255, 0.4)',
              boxShadow: '0 0 15px rgba(162, 89, 255, 0.3), inset 0 0 15px rgba(162, 89, 255, 0.1)',
              pointerEvents: 'none',
              opacity: 0.8,
            }} />
            
            <div
              key={exampleIndex}
              style={{
                fontSize: '12px',
                fontWeight: '400',
                color: '#ffffff',
                lineHeight: '1.4',
                textAlign: 'left',
                animation: 'slideIn 0.5s ease-out',
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              {exampleMessages[exampleIndex]}
              <span style={{
                display: 'inline-block',
                width: '2px',
                height: '14px',
                background: '#a259ff',
                marginLeft: '4px',
                animation: 'blink 1s infinite',
                verticalAlign: 'middle',
              }} />
            </div>
            
            {/* Send Button */}
            <button
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '50%',
                background: 'linear-gradient(135deg, #a259ff 0%, #6366f1 100%)',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                flexShrink: 0,
                boxShadow: '0 2px 8px rgba(162, 89, 255, 0.4)',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'scale(1.1)';
                e.currentTarget.style.boxShadow = '0 4px 12px rgba(162, 89, 255, 0.6)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'scale(1)';
                e.currentTarget.style.boxShadow = '0 2px 8px rgba(162, 89, 255, 0.4)';
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="22" y1="2" x2="11" y2="13"></line>
                <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
              </svg>
            </button>
          </div>

          {/* Supported Networks - Chain Logos */}
          <div style={{
            marginBottom: '32px',
            width: '100%',
          }}>
            <p style={{
              margin: '0 0 16px 0',
              fontSize: '11px',
              fontWeight: '600',
              color: '#a0a0a0',
              textTransform: 'uppercase',
              letterSpacing: '1.5px',
              textAlign: 'center',
            }}>
              Supported Networks
            </p>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '20px',
              flexWrap: 'wrap',
            }}>
              {[
                { name: 'Ethereum', logo: 'assets/images/networks/ethereum.png', color: '#627EEA', glow: '#627EEA' },
                { name: 'Polygon', logo: 'assets/images/networks/polygon.png', color: '#8247E5', glow: '#8247E5' },
                { name: 'Arbitrum', logo: 'assets/images/networks/arbitrium.png', color: '#28A0F0', glow: '#28A0F0' },
                { name: 'Optimism', logo: 'assets/images/networks/optimism.png', color: '#FF0420', glow: '#FF0420' },
                { name: 'Base', logo: 'assets/images/networks/base.png', color: '#0052FF', glow: '#0052FF' },
                { name: 'Solana', logo: 'assets/images/networks/solana.png', color: '#9945FF', glow: '#9945FF' },
              ].map((chain, idx) => {
                // Get base URL using helper function
                const baseUrl = getServerBaseUrl();
                const logoUrl = chain.logo.startsWith('http') 
                  ? chain.logo 
                  : baseUrl 
                    ? `${baseUrl}/${chain.logo}` 
                    : `/${chain.logo}`;
                
                return (
                  <div
                  key={idx}
                  className={`chain-logo-container chain-${chain.name.toLowerCase()}`}
                  style={{
                    width: '56px',
                    height: '56px',
                    borderRadius: '50%',
                    background: `linear-gradient(135deg, rgba(255, 255, 255, 0.1) 0%, rgba(255, 255, 255, 0.05) 100%)`,
                    border: `2px solid ${chain.color}40`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                    overflow: 'visible',
                    transition: 'all 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
                    cursor: 'pointer',
                    boxShadow: `0 0 20px ${chain.color}30, 0 0 40px ${chain.color}20, inset 0 0 20px ${chain.color}10`,
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.border = `2px solid ${chain.color}CC`;
                    e.currentTarget.style.transform = 'scale(1.15) translateY(-2px)';
                    e.currentTarget.style.boxShadow = `0 0 30px ${chain.color}80, 0 0 60px ${chain.color}50, 0 8px 24px ${chain.color}40, inset 0 0 30px ${chain.color}20`;
                    const glow = e.currentTarget.querySelector('.chain-glow') as HTMLElement;
                    const outerGlow = e.currentTarget.querySelector('.chain-glow-outer') as HTMLElement;
                    if (glow) {
                      glow.style.opacity = '1';
                      glow.style.transform = 'scale(1.2)';
                    }
                    if (outerGlow) {
                      outerGlow.style.opacity = '0.8';
                      outerGlow.style.transform = 'scale(1.5)';
                    }
                    const img = e.currentTarget.querySelector('img') as HTMLImageElement;
                    if (img) {
                      img.style.filter = `drop-shadow(0 0 12px ${chain.color}CC) brightness(1.2)`;
                      img.style.transform = 'scale(1.1)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.border = `2px solid ${chain.color}40`;
                    e.currentTarget.style.transform = 'scale(1)';
                    e.currentTarget.style.boxShadow = `0 0 20px ${chain.color}30, 0 0 40px ${chain.color}20, inset 0 0 20px ${chain.color}10`;
                    const glow = e.currentTarget.querySelector('.chain-glow') as HTMLElement;
                    const outerGlow = e.currentTarget.querySelector('.chain-glow-outer') as HTMLElement;
                    if (glow) {
                      glow.style.opacity = '0.6';
                      glow.style.transform = 'scale(1)';
                    }
                    if (outerGlow) {
                      outerGlow.style.opacity = '0.4';
                      outerGlow.style.transform = 'scale(1)';
                    }
                    const img = e.currentTarget.querySelector('img') as HTMLImageElement;
                    if (img) {
                      img.style.filter = `drop-shadow(0 0 8px ${chain.color}60)`;
                      img.style.transform = 'scale(1)';
                    }
                  }}
                >
                  {/* Outer glow ring */}
                  <div
                    className="chain-glow-outer"
                    style={{
                      position: 'absolute',
                      inset: '-8px',
                      borderRadius: '50%',
                      background: `radial-gradient(circle, ${chain.color}40 0%, transparent 70%)`,
                      opacity: 0.4,
                      transition: 'all 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
                      filter: 'blur(12px)',
                      zIndex: 0,
                    }}
                  />
                  {/* Inner glow effect */}
                  <div
                    className="chain-glow"
                    style={{
                      position: 'absolute',
                      inset: '4px',
                      borderRadius: '50%',
                      background: `radial-gradient(circle, ${chain.color}60 0%, transparent 70%)`,
                      opacity: 0.6,
                      transition: 'all 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
                      filter: 'blur(10px)',
                      zIndex: 1,
                    }}
                  />
                  {/* Pulsing glow animation */}
                  <div
                    className="chain-pulse"
                    style={{
                      position: 'absolute',
                      inset: '0',
                      borderRadius: '50%',
                      background: `radial-gradient(circle, ${chain.color}30 0%, transparent 70%)`,
                      opacity: 0,
                      animation: 'chainPulse 3s ease-in-out infinite',
                      filter: 'blur(8px)',
                      zIndex: 1,
                    }}
                  />
                  <img
                    src={logoUrl}
                    alt={chain.name}
                    style={{
                      width: '36px',
                      height: '36px',
                      objectFit: 'contain',
                      position: 'relative',
                      zIndex: 2,
                      opacity: 1,
                      filter: `drop-shadow(0 0 8px ${chain.color}60)`,
                      transition: 'all 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
                    }}
                    onError={(e) => {
                      // Fallback: show first letter
                      const img = e.target as HTMLImageElement;
                      img.style.display = 'none';
                      const parent = img.parentElement;
                      if (parent && !parent.querySelector('.chain-fallback')) {
                        const fallback = document.createElement('div');
                        fallback.className = 'chain-fallback';
                        fallback.style.cssText = `position: relative; z-index: 2; color: ${chain.color}; font-size: 24px; font-weight: bold; text-shadow: 0 0 12px ${chain.color}CC;`;
                        fallback.textContent = chain.name.charAt(0);
                        parent.appendChild(fallback);
                      }
                    }}
                  />
                  </div>
                );
              })}
            </div>
          </div>

          {/* Disconnect Button */}
          <button
            onClick={() => {
              logout();
              setAuthState({ isAuthenticated: false, token: null, user: null });
              delete (window as any).__BLOQZ_AUTH_TOKEN__;
              delete (window as any).__BLOQZ_USER__;
            }}
            style={{
              background: 'rgba(255, 255, 255, 0.1)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              borderRadius: '8px',
              padding: '8px 16px',
              fontSize: '12px',
              cursor: 'pointer',
              color: '#a0a0a0',
              transition: 'all 0.2s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.15)';
              e.currentTarget.style.color = '#ffffff';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)';
              e.currentTarget.style.color = '#a0a0a0';
            }}
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  }

  return null;
}

function AuthWidget() {
  if (!PRIVY_APP_ID) {
    return (
      <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
        <div
          style={{
            background: '#fee',
            borderRadius: '12px',
            padding: '16px',
            border: '1px solid #fcc',
            color: '#c33',
          }}
        >
          Privy App ID not configured
        </div>
      </div>
    );
  }

  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        appearance: {
          theme: 'dark',
          accentColor: '#a259ff',
          loginMessage: 'Connect your wallet to use Bloqz',
          walletList: ['metamask', 'coinbase_wallet'],
          // Optimize modal size for widget
          showWalletLoginFirst: false,
        },
        embeddedWallets: {
          ethereum: {
            createOnLogin: 'users-without-wallets',
          },
          solana: {
            createOnLogin: 'users-without-wallets',
          },
        },
        defaultChain: base,
        supportedChains: [base, polygon, arbitrum, optimism, mainnet],
        loginMethods: ['wallet', 'email', 'sms', 'google', 'twitter', 'discord', 'github', 'apple', 'farcaster'],
        legal: {
          termsAndConditionsUrl: 'https://bloqz.io/terms',
          privacyPolicyUrl: 'https://bloqz.io/privacy',
        },
      }}
      data-privy-provider="true"
    >
      <AuthWidgetContent />
    </PrivyProvider>
  );
}

// Mount the widget
console.log('[AuthWidget] Script loaded, attempting to mount...');
console.log('[AuthWidget] Root element exists:', !!document.getElementById('root'));
console.log('[AuthWidget] Window PRIVY_APP_ID:', (window as any).PRIVY_APP_ID ? 'SET' : 'MISSING');
console.log('[AuthWidget] Window BLOQZ_API_URL:', (window as any).BLOQZ_API_URL);

const rootElement = document.getElementById('root');
if (rootElement) {
  console.log('[AuthWidget] Mounting React app...');
  try {
    const root = createRoot(rootElement);
    root.render(<AuthWidget />);
    console.log('[AuthWidget] React app mounted successfully');
  } catch (error) {
    console.error('[AuthWidget] Error mounting React app:', error);
  }
} else {
  console.error('[AuthWidget] Root element not found!');
}

export default AuthWidget;

