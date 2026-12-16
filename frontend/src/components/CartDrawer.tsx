import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { api } from '../services/api';
import { formatINR, getProductArt } from '../utils/format';
import { Button } from './ui/Primitives';

export function CartDrawer() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, shoppingMode, isCartDrawerOpen, setCartDrawerOpen } = useAppStore();

  const { data: cart } = useQuery({
    queryKey: ['cart', shoppingMode, Boolean(user)],
    queryFn: async () => (await api.get(`/carts?mode=${shoppingMode}`)).data.data,
    enabled: Boolean(user) && isCartDrawerOpen,
  });

  if (!isCartDrawerOpen) return null;

  const updateQty = async (productId: string, quantity: number) => {
    await api.patch(`/carts/items/${productId}`, { mode: shoppingMode, quantity });
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const clearCart = async () => {
    await api.delete(`/carts?mode=${shoppingMode}`);
    await qc.invalidateQueries({ queryKey: ['cart'] });
  };

  const groups = cart?.shopGroups || [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-sm">
      <div className="w-full max-w-md bg-white h-full flex flex-col shadow-2xl">
        <div className="px-5 py-4 rh-topbar-fade border-b border-blue-100/70 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-blue-600" />
            <h2 className="text-lg font-extrabold text-slate-900">
              My {shoppingMode === 'b2b' ? 'Wholesale' : 'Grocery'} Cart
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {groups.length > 0 && (
              <button
                type="button"
                onClick={clearCart}
                className="text-xs font-semibold text-rose-600 hover:underline flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => setCartDrawerOpen(false)}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 rh-ambient-page">
          {!user ? (
            <div className="bg-white rounded-2xl p-6 text-center border border-slate-100">
              <p className="font-bold text-slate-800">Please log in to manage your cart</p>
              <p className="text-xs text-slate-500 mt-1">
                Sign in with your mobile OTP or demo credentials to shop from Bhopal Kiranas & Wholesalers.
              </p>
              <Button
                className="mt-4 w-full"
                onClick={() => {
                  setCartDrawerOpen(false);
                  navigate('/login');
                }}
              >
                Login / Register
              </Button>
            </div>
          ) : groups.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 text-center border border-slate-100">
              <p className="font-bold text-slate-800">Your cart is empty</p>
              <p className="text-xs text-slate-500 mt-1">Add fresh groceries or wholesale bulk items to get started.</p>
              <Button
                className="mt-4"
                variant="outline"
                onClick={() => {
                  setCartDrawerOpen(false);
                  navigate('/marketplace');
                }}
              >
                Browse Products
              </Button>
            </div>
          ) : (
            <>
              {groups.length > 1 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex gap-2.5 text-xs text-amber-900">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Your cart includes items from <strong>{groups.length} different shops</strong>. At checkout, we
                    automatically split them into independent orders to keep inventory & Khata credit separated.
                  </span>
                </div>
              )}

              {groups.map(
                (grp: {
                  sellerId: string;
                  sellerName: string;
                  subtotalPaise: number;
                  items: Array<{
                    productId: string;
                    name: string;
                    packSize: string;
                    image?: string;
                    quantity: number;
                    unitPricePaise: number;
                    lineTotalPaise: number;
                  }>;
                }) => (
                  <div key={grp.sellerId} className="bg-white rounded-2xl border border-slate-200/80 p-3.5 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <span className="text-xs font-extrabold text-blue-700">{grp.sellerName}</span>
                      <span className="text-xs font-bold text-slate-700">{formatINR(grp.subtotalPaise)}</span>
                    </div>
                    {grp.items.map((item) => (
                      <div key={item.productId} className="flex items-center gap-3">
                        <img
                          src={item.image || getProductArt(item.name)}
                          alt={item.name}
                          className="w-12 h-12 rounded-xl object-cover bg-surface shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{item.name}</p>
                          <p className="text-xs text-slate-500">
                            {item.packSize} • {formatINR(item.unitPricePaise)}
                          </p>
                        </div>
                        <div className="flex items-center bg-blue-600 text-white rounded-lg overflow-hidden">
                          <button
                            type="button"
                            onClick={() => updateQty(item.productId, item.quantity - 1)}
                            className="px-2 py-1 hover:bg-blue-700"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="px-2 text-xs font-bold">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => updateQty(item.productId, item.quantity + 1)}
                            className="px-2 py-1 hover:bg-blue-700"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}
            </>
          )}
        </div>

        {user && groups.length > 0 && (
          <div className="p-4 border-t border-slate-200 bg-white space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-600 font-medium">Items Subtotal</span>
              <span className="text-lg font-extrabold text-slate-900">{formatINR(cart?.subtotalPaise)}</span>
            </div>
            <Button
              className="w-full"
              size="lg"
              onClick={() => {
                setCartDrawerOpen(false);
                navigate(shoppingMode === 'b2b' ? '/b2b' : '/checkout');
              }}
            >
              Proceed to Checkout ({formatINR(cart?.subtotalPaise)})
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
