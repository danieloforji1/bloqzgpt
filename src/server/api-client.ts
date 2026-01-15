import axios, { AxiosInstance } from 'axios';

export interface ChatResponse {
  sessionId: string;
  chatMessage?: {
    id: string;
    content: string;
  };
  reply?: {
    content?: string;
    explanation?: string;
    responseType?: string;
    transaction?: any;
    marketMovers?: any[];
    receiveData?: any;
    metadata?: {
      action?: string;
      transactionIntent?: string;
      transactionData?: any;
      token?: string;
      amount?: string;
      network?: string;
      fiatCurrency?: string;
      [key: string]: any;
    };
    transakParams?: any;
    [key: string]: any;
  };
}

export interface BalanceResponse {
  balances: Array<{
    tokenAddress: string;
    symbol: string;
    name: string;
    balance: string;
    decimals: number;
    price?: number;
    value?: number;
  }>;
}

export interface MarketMover {
  name: string;
  symbol: string;
  price: number;
  change: number;
}

export class BloqzApiClient {
  private api: AxiosInstance;
  private authToken?: string;
  private defaultSessionId?: string; // Cache default session ID per client instance

  constructor(baseURL: string) {
    this.api = axios.create({
      baseURL,
      timeout: 30000,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
    });

    // Add request interceptor for auth
    this.api.interceptors.request.use((config) => {
      // Try to get token from multiple sources (in priority order)
      let token = this.authToken;
      
      // 1. Use cached token if available
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
        return config;
      }
      
      // 2. Check window for token set by auth widget (browser context only)
      if (typeof window !== 'undefined' && (window as any).__BLOQZ_AUTH_TOKEN__) {
        token = (window as any).__BLOQZ_AUTH_TOKEN__;
        this.authToken = token; // Cache it
        config.headers.Authorization = `Bearer ${token}`;
        return config;
      }
      
      // 3. If no token found, log warning (but don't fail - some endpoints might be public)
      if (!token) {
        console.warn('[BloqzApiClient] ⚠️ No auth token available for API request to:', config.url);
      }
      
      return config;
    });
  }

  setAuthToken(token: string) {
    this.authToken = token;
  }

  // Auto-detect auth token from window (set by auth widget)
  initializeAuth() {
    if (typeof window !== 'undefined' && (window as any).__BLOQZ_AUTH_TOKEN__) {
      this.authToken = (window as any).__BLOQZ_AUTH_TOKEN__;
      console.log('[BloqzApiClient] Auto-initialized auth token from window');
    }
  }

  async getChatSessions(page = 1, limit = 20): Promise<{ sessions: any[] }> {
    const response = await this.api.get('/api/chat/sessions', {
      params: { page, limit },
    });
    return response.data;
  }

  async createChatSession(title?: string, metadata?: Record<string, any>): Promise<{ session: any }> {
    const response = await this.api.post('/api/chat/sessions', {
      title: title || 'New Chat',
      metadata: metadata || {},
    });
    return response.data;
  }

  async getOrCreateDefaultSession(): Promise<string> {
    // Return cached session ID if available
    if (this.defaultSessionId) {
      return this.defaultSessionId;
    }

    // Try to get from window global (set by auth widget in browser context)
    if (typeof window !== 'undefined' && (window as any).__BLOQZ_SESSION_ID__) {
      const sessionId = (window as any).__BLOQZ_SESSION_ID__ as string;
      this.defaultSessionId = sessionId;
      return sessionId;
    }

    // Get or create default session
    try {
      const sessionsResponse = await this.getChatSessions(1, 1);
      if (sessionsResponse.sessions && sessionsResponse.sessions.length > 0) {
        // Use the most recent session (first in list, sorted by lastMessageAt DESC)
        const sessionId = sessionsResponse.sessions[0].id;
        this.defaultSessionId = sessionId;
        return sessionId;
      } else {
        // Create a new default session
        const newSessionResponse = await this.createChatSession('ChatGPT Chat');
        const sessionId = newSessionResponse.session?.id || (newSessionResponse as any).id;
        if (sessionId) {
          this.defaultSessionId = sessionId;
          return sessionId;
        }
        throw new Error('Failed to create session: no session ID returned');
      }
    } catch (error) {
      console.error('[BloqzApiClient] Error getting/creating default session:', error);
      throw error;
    }
  }

  async sendChatMessage(message: string, sessionId?: string): Promise<ChatResponse> {
    // Use provided sessionId, or get/create default session
    const finalSessionId = sessionId || await this.getOrCreateDefaultSession();

    // Use the correct endpoint format
    const response = await this.api.post(`/api/chat/sessions/${finalSessionId}/messages`, {
      role: 'user',
      content: message,
    });
    return response.data;
  }

  async getWalletBalances(
    network: string,
    walletAddress: string,
    tokenAddress?: string
  ): Promise<BalanceResponse['balances']> {
    const params: any = { network, walletAddress };
    if (tokenAddress) {
      params.tokenAddress = tokenAddress;
    }

    // Log the request
    console.log('\n' + '='.repeat(100));
    console.log('[BloqzApiClient] 📤 getWalletBalances request:');
    console.log('[BloqzApiClient]   Network:', network);
    console.log('[BloqzApiClient]   WalletAddress:', walletAddress);
    console.log('[BloqzApiClient]   TokenAddress:', tokenAddress || 'N/A');
    console.log('[BloqzApiClient]   Has Auth Token:', !!(this as any).authToken ? 'YES' : 'NO');
    console.log('[BloqzApiClient]   Endpoint: GET /api/transactions/wallet/balances');
    console.log('='.repeat(100) + '\n');

    try {
      const response = await this.api.get('/api/transactions/wallet/balances', { params });
      
      // Log the response
      console.log('\n' + '='.repeat(100));
      console.log('[BloqzApiClient] 📥 getWalletBalances response:');
      console.log('[BloqzApiClient]   Status:', response.status);
      console.log('[BloqzApiClient]   Balances count:', response.data?.balances?.length || 0);
      console.log('[BloqzApiClient]   Full response:', JSON.stringify(response.data, null, 2));
      console.log('='.repeat(100) + '\n');
      
      return response.data.balances || [];
    } catch (error: any) {
      // Log the error
      console.error('\n' + '='.repeat(100));
      console.error('[BloqzApiClient] ❌ getWalletBalances ERROR:');
      console.error('[BloqzApiClient]   Status:', error.response?.status || error.status || 'N/A');
      console.error('[BloqzApiClient]   Message:', error.response?.data?.message || error.message || 'Unknown error');
      console.error('[BloqzApiClient]   Full error:', JSON.stringify({
        status: error.response?.status,
        statusText: error.response?.statusText,
        data: error.response?.data,
        message: error.message,
      }, null, 2));
      console.error('='.repeat(100) + '\n');
      
      throw error;
    }
  }

  async processTransaction(
    prompt: string,
    network?: string,
    sessionId?: string
  ): Promise<ChatResponse> {
    // Use provided sessionId, or get/create default session
    const finalSessionId = sessionId || await this.getOrCreateDefaultSession();

    // Log request to backend
    console.log('\n' + '='.repeat(80));
    console.log('[BloqzApiClient] 📤 Sending processTransaction request to backend:');
    console.log('[BloqzApiClient]   Endpoint: POST /api/chat/sessions/' + finalSessionId + '/messages');
    console.log('[BloqzApiClient]   Prompt:', prompt);
    console.log('[BloqzApiClient]   Network:', network || 'not specified');
    console.log('[BloqzApiClient]   SessionId:', finalSessionId);
    console.log('[BloqzApiClient]   Has Auth Token:', !!(this as any).authToken ? 'YES' : 'NO');
    console.log('='.repeat(80) + '\n');

    // Use the correct endpoint format
    const response = await this.api.post(`/api/chat/sessions/${finalSessionId}/messages`, {
      role: 'user',
      content: prompt,
      network,
    });
    
    // Log response from backend
    console.log('\n' + '='.repeat(80));
    console.log('[BloqzApiClient] 📥 Received response from backend:');
    console.log('[BloqzApiClient]   Status:', response.status);
    console.log('[BloqzApiClient]   Full Response:', JSON.stringify(response.data, null, 2));
    console.log('[BloqzApiClient]   Reply Type:', response.data?.reply?.responseType || 'N/A');
    console.log('[BloqzApiClient]   Has Transaction:', !!response.data?.reply?.transaction);
    console.log('[BloqzApiClient]   Has TransakParams:', !!(response.data?.reply as any)?.transakParams);
    console.log('[BloqzApiClient]   Metadata Action:', response.data?.reply?.metadata?.action || 'N/A');
    console.log('[BloqzApiClient]   Transaction Intent:', response.data?.reply?.metadata?.transactionIntent || 'N/A');
    console.log('[BloqzApiClient]   Has TransactionData:', !!response.data?.reply?.metadata?.transactionData);
    console.log('='.repeat(80) + '\n');
    
    return response.data;
  }

  async getMarketData(type: 'trending' | 'gainers' | 'losers'): Promise<MarketMover[]> {
    // For now, we'll fetch from CoinGecko directly in the widget
    // But we can also call the backend if it has this endpoint
    try {
      if (type === 'trending') {
        const trendingResponse = await axios.get('https://api.coingecko.com/api/v3/search/trending');
        const coinIds = trendingResponse.data.coins
          .slice(0, 10)
          .map((coin: any) => coin.item.id)
          .join(',');

        const marketResponse = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
          params: {
            vs_currency: 'usd',
            ids: coinIds,
            order: 'market_cap_desc',
            per_page: 10,
            page: 1,
            sparkline: false,
            price_change_percentage: '24h',
          },
        });

        return marketResponse.data.map((coin: any) => ({
          name: coin.name,
          symbol: coin.symbol.toUpperCase(),
          price: coin.current_price,
          change: coin.price_change_percentage_24h || 0,
        }));
      } else {
        // For gainers/losers, use the backend if available, otherwise CoinGecko
        const order = type === 'gainers' ? 'price_change_percentage_24h_desc' : 'price_change_percentage_24h_asc';
        const marketResponse = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
          params: {
            vs_currency: 'usd',
            order,
            per_page: 10,
            page: 1,
            sparkline: false,
            price_change_percentage: '24h',
          },
        });

        return marketResponse.data.map((coin: any) => ({
          name: coin.name,
          symbol: coin.symbol.toUpperCase(),
          price: coin.current_price,
          change: coin.price_change_percentage_24h || 0,
        }));
      }
    } catch (error) {
      console.error('Error fetching market data:', error);
      return [];
    }
  }

  async getPortfolioSummary(walletAddress: string): Promise<any> {
    try {
      // Try to get portfolio from backend
      const response = await this.api.get(`/api/portfolio/summary`, {
        params: { walletAddress },
      });
      return response.data;
    } catch (error) {
      console.error('Error fetching portfolio:', error);
      // Return empty portfolio if endpoint doesn't exist
      return {
        totalValue: 0,
        networks: [],
        tokens: [],
      };
    }
  }

  // Strategies
  async getStrategies(status?: string): Promise<any[]> {
    const params = status ? { status } : {};
    const response = await this.api.get('/api/strategies', { params });
    return response.data.data || [];
  }

  async getStrategyDetails(strategyId: string): Promise<any> {
    const response = await this.api.get(`/api/strategies/${strategyId}`);
    return response.data.data;
  }

  async createStrategy(strategyData: any): Promise<any> {
    const response = await this.api.post('/api/strategies', strategyData);
    return response.data.data;
  }

  async startStrategy(strategyId: string): Promise<any> {
    const response = await this.api.post(`/api/strategies/${strategyId}/start`);
    return response.data.data;
  }

  async stopStrategy(strategyId: string): Promise<any> {
    const response = await this.api.post(`/api/strategies/${strategyId}/stop`);
    return response.data.data;
  }

  async getStrategyTemplates(): Promise<any[]> {
    const response = await this.api.get('/api/strategies/templates');
    return response.data.data || [];
  }

  // Notifications
  async getNotifications(page = 1, limit = 20, status?: string): Promise<any> {
    const params: any = { page, limit };
    if (status) params.status = status;
    const response = await this.api.get('/api/notifications', { params });
    return response.data.data;
  }

  async markNotificationRead(notificationId: string): Promise<void> {
    await this.api.patch(`/api/notifications/${notificationId}/read`);
  }

  async markAllNotificationsRead(): Promise<void> {
    await this.api.patch('/api/notifications/mark-all-read');
  }

  async getPriceAlerts(): Promise<any[]> {
    const response = await this.api.get('/api/notifications/price-alerts');
    return response.data.data || [];
  }

  async addPriceAlert(alertData: { symbol: string; targetPrice: number; type: string; message?: string }): Promise<void> {
    await this.api.post('/api/notifications/price-alerts', alertData);
  }

  async removePriceAlert(symbol: string, targetPrice: number): Promise<void> {
    await this.api.delete('/api/notifications/price-alerts', { data: { symbol, targetPrice } });
  }

  // Contacts
  async getContacts(): Promise<any[]> {
    const response = await this.api.get('/api/contacts');
    return response.data.data || [];
  }

  async addContact(contactData: any): Promise<any> {
    const response = await this.api.post('/api/contacts', contactData);
    return response.data.data;
  }

  async updateContact(contactId: string, contactData: any): Promise<any> {
    const response = await this.api.put(`/api/contacts/${contactId}`, contactData);
    return response.data.data;
  }

  async deleteContact(contactId: string): Promise<void> {
    await this.api.delete(`/api/contacts/${contactId}`);
  }

  async searchContacts(query: string): Promise<any[]> {
    const response = await this.api.get('/api/contacts/search', { params: { q: query } });
    return response.data.data || [];
  }

  // Requests
  async getRequests(type?: 'sent' | 'received' | 'all'): Promise<any[]> {
    const params = type ? { type } : {};
    const response = await this.api.get('/api/requests', { params });
    return response.data.data || [];
  }

  async createRequest(requestData: any): Promise<any> {
    const response = await this.api.post('/api/requests', requestData);
    return response.data.data;
  }

  async getRequestById(requestId: string): Promise<any> {
    const response = await this.api.get(`/api/requests/${requestId}`);
    return response.data.data;
  }

  async respondToRequest(requestId: string, action: 'accept' | 'decline'): Promise<any> {
    const response = await this.api.post(`/api/requests/${requestId}/respond`, { action });
    return response.data.data;
  }

  // ENS
  async resolveENS(domain: string): Promise<string | null> {
    try {
      const response = await this.api.get('/api/ens/resolve', { params: { domain } });
      return response.data.data?.address || null;
    } catch (error: any) {
      if (error.response?.status === 404) return null;
      throw error;
    }
  }

  async reverseResolveENS(address: string): Promise<string | null> {
    try {
      const response = await this.api.get('/api/ens/reverse', { params: { address } });
      return response.data.data?.name || null;
    } catch (error: any) {
      if (error.response?.status === 404) return null;
      throw error;
    }
  }

  async smartResolve(input: string, chainId?: number): Promise<any> {
    const params: any = { input };
    if (chainId) params.chainId = chainId;
    const response = await this.api.get('/api/ens/smart-resolve', { params });
    return response.data.data;
  }

  // Portfolio
  async getPortfolioOverview(walletAddresses?: { evm?: string; solana?: string }): Promise<any> {
    // Get wallet addresses - either passed as parameter, from backend, or from window (browser context)
    let addresses: { evm?: string; solana?: string } = walletAddresses || {};
    
    // If no addresses provided, try to get from backend using auth token
    if (!addresses.evm && !addresses.solana) {
      try {
        console.log('[BloqzApiClient] No wallet addresses provided, fetching from backend...');
        const wallets = await this.getWallets();
        console.log('[BloqzApiClient] Fetched wallets from backend:', wallets?.length || 0);
        
        if (wallets && Array.isArray(wallets) && wallets.length > 0) {
          // Find EVM wallets (addresses starting with 0x)
          const evmWallet = wallets.find((w: any) => 
            w.address?.startsWith('0x')
          );
          
          // Find Solana wallets (addresses NOT starting with 0x, or network is solana)
          const solanaWallet = wallets.find((w: any) => 
            w.network?.toLowerCase() === 'solana' ||
            (w.address && !w.address.startsWith('0x') && w.address.length > 32)
          );
          
          console.log('[BloqzApiClient] Found EVM wallet:', evmWallet?.address);
          console.log('[BloqzApiClient] Found Solana wallet:', solanaWallet?.address);
          
          addresses = {
            evm: evmWallet?.address,
            solana: solanaWallet?.address,
          };
        }
      } catch (error) {
        console.warn('[BloqzApiClient] Could not fetch wallets from backend:', error);
        // Continue - will try window fallback or throw error
      }
    }
    
    console.log('[BloqzApiClient] Using wallet addresses:', {
      evm: addresses.evm ? `${addresses.evm.slice(0, 6)}...${addresses.evm.slice(-4)}` : 'none',
      solana: addresses.solana ? `${addresses.solana.slice(0, 6)}...${addresses.solana.slice(-4)}` : 'none',
    });
    
    // Try to get from window if in browser context (for widgets) - fallback
    if (typeof window !== 'undefined' && (window as any).__BLOQZ_USER__ && !addresses.evm && !addresses.solana) {
      const user = (window as any).__BLOQZ_USER__;
      const wallets = user.wallets || [];
      
      const evmWallet = wallets.find((w: any) => 
        w.network?.includes('eip155') || 
        w.network === '1' || 
        w.address?.startsWith('0x')
      );
      const solanaWallet = wallets.find((w: any) => 
        w.network?.includes('solana') || 
        w.network === 'solana' ||
        (w.address && !w.address.startsWith('0x'))
      );
      
      addresses = {
        evm: evmWallet?.address,
        solana: solanaWallet?.address,
      };
    }
    
    if (!addresses.evm && !addresses.solana) {
      throw new Error('No wallet addresses found. Please connect your wallet first or provide wallet addresses.');
    }

    // Fetch balances from all networks (same as web version)
    const allBalances: any[] = [];
    const evmNetworks = ['ethereum', 'polygon', 'arbitrum', 'optimism', 'base'];
    let totalValue = 0;

    // Fetch EVM balances
    if (addresses.evm) {
      console.log('[BloqzApiClient] Fetching EVM balances for:', addresses.evm);
      for (const network of evmNetworks) {
        try {
          console.log(`[BloqzApiClient] Fetching ${network} balances...`);
          const balances = await this.getWalletBalances(network, addresses.evm!);
          console.log(`[BloqzApiClient] ${network} balances:`, balances?.length || 0, 'tokens');
          
          if (balances && Array.isArray(balances) && balances.length > 0) {
            const networkBalances = balances.map((token: any) => {
              const balance = parseFloat(token.balance || '0');
              const price = parseFloat(token.priceUSD || token.price || token.value || '0');
              const balanceUSD = balance * price;
              
              return {
                ...token,
                network: network,
                balanceUSD: balanceUSD.toFixed(2),
                value: balanceUSD, // For widget compatibility
              };
            });
            allBalances.push(...networkBalances);
            
            // Calculate total value
            networkBalances.forEach((token: any) => {
              totalValue += parseFloat(token.balanceUSD || '0');
            });
            
            console.log(`[BloqzApiClient] ${network} total value: $${networkBalances.reduce((sum, t) => sum + parseFloat(t.balanceUSD || '0'), 0).toFixed(2)}`);
          }
          // Small delay between network calls
          await new Promise(resolve => setTimeout(resolve, 200));
        } catch (error) {
          console.error(`[BloqzApiClient] Error fetching ${network} balances:`, error);
          // Continue with other networks
        }
      }
    }

    // Fetch Solana balances
    if (addresses.solana) {
      try {
        console.log('[BloqzApiClient] Fetching Solana balances for:', addresses.solana);
        const balances = await this.getWalletBalances('solana', addresses.solana);
        console.log('[BloqzApiClient] Solana balances:', balances?.length || 0, 'tokens');
        
        if (balances && Array.isArray(balances) && balances.length > 0) {
          const solanaBalances = balances.map((token: any) => {
            const balance = parseFloat(token.balance || '0');
            const price = parseFloat(token.priceUSD || token.price || token.value || '0');
            const balanceUSD = balance * price;
            
            return {
              ...token,
              network: 'solana',
              balanceUSD: balanceUSD.toFixed(2),
              value: balanceUSD, // For widget compatibility
            };
          });
          allBalances.push(...solanaBalances);
          
          // Calculate total value
          solanaBalances.forEach((token: any) => {
            totalValue += parseFloat(token.balanceUSD || '0');
          });
          
          console.log(`[BloqzApiClient] Solana total value: $${solanaBalances.reduce((sum, t) => sum + parseFloat(t.balanceUSD || '0'), 0).toFixed(2)}`);
        }
      } catch (error) {
        console.error('[BloqzApiClient] Error fetching Solana balances:', error);
      }
    }
    
    console.log('[BloqzApiClient] Portfolio overview complete:', {
      totalValue: totalValue.toFixed(2),
      networks: Array.from(new Set(allBalances.map(b => b.network))),
      tokenCount: allBalances.length,
    });

    // Group tokens by network and calculate network totals (for widget display)
    const networkMap = new Map<string, number>();
    allBalances.forEach((token: any) => {
      const network = token.network || 'unknown';
      const value = parseFloat(token.balanceUSD || '0');
      networkMap.set(network, (networkMap.get(network) || 0) + value);
    });
    
    // Convert network map to array format expected by widget
    const networks = Array.from(networkMap.entries()).map(([network, value]) => ({
      network,
      value,
    }));
    
    // Format tokens for widget
    const formattedTokens = allBalances.map((token: any) => ({
      symbol: token.symbol || token.token || 'UNKNOWN',
      name: token.name || token.token || 'Unknown Token',
      balance: token.balance || '0',
      value: parseFloat(token.balanceUSD || token.value || '0'),
      network: token.network || 'unknown',
    }));
    
    // Return portfolio overview in the format expected by widget
    return {
      totalValue: parseFloat(totalValue.toFixed(2)),
      networks: networks,
      tokens: formattedTokens,
      balances: allBalances, // For compatibility
    };
  }

  async getPortfolioHistory(walletAddress: string, days = 30): Promise<any[]> {
    const response = await this.api.get(`/api/portfolio/history/${walletAddress}`, {
      params: { days },
    });
    return response.data.data || [];
  }

  async getPortfolioPerformance(walletAddress: string): Promise<any> {
    const response = await this.api.get(`/api/portfolio/performance/${walletAddress}`);
    return response.data.data;
  }

  async getPortfolioTransactions(walletAddress: string, page = 1, limit = 50): Promise<any> {
    const response = await this.api.get(`/api/portfolio/transactions/${walletAddress}`, {
      params: { page, limit },
    });
    return response.data.data;
  }

  // Wallets
  async getWallets(): Promise<any[]> {
    const response = await this.api.get('/api/wallets');
    return response.data.wallets || response.data.data || [];
  }

  async addWallet(walletData: any): Promise<any> {
    const response = await this.api.post('/api/wallets', walletData);
    return response.data.data;
  }
}

