export interface WholesalerDashboardNavFilter {
  ordersStatus?: string;
  productsSearch?: string;
  inventoryStock?: 'all' | 'low' | 'out' | 'expired';
  retailersStatus?: string;
  retailersSearch?: string;
  retailerRelId?: string;
  creditFilter?: 'all' | 'outstanding' | 'overdue';
}

export function WholesalerOverviewModule(_props: {
  onNavigate?: (tab: string, filter?: WholesalerDashboardNavFilter) => void;
}) {
  return <div className="min-h-[60vh]" />;
}
