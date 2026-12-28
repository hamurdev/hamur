import type { Billing, Product } from "@hamur/polar/server"

export function planDetails(plan: Billing["subscriptions"][number], product: Product) {
  return {
    quantity: plan.quantity,
    amount: plan.amount,
    currency: plan.currency,
    fixed: product.price,
    tiers: product.tiers,
  }
}
