// Staging-only Checkout orchestration. No credentials or network calls here.
// The caller must authenticate/authorize the guest and provide an isolated
// sandbox Stripe client, trusted return URLs and an atomic reservation adapter.
import {checkoutStageDecision,stageIdempotencyKey} from '../../../src/checkout-stage.js';
import {verifiedStripeCheckoutUrl} from '../../../src/checkout-url.js';

export async function createStagedCheckout({plan,stage,returnOrigin,returnPath='/prototype/',integrationIdentifier,enabled=false}, {stripe,reserve,persist}) {
  if(enabled!==true) throw new Error('Sandbox checkout is disabled.');
  const origin=new URL(returnOrigin);
  if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||
     typeof returnPath!=='string'||!/^\/[a-zA-Z0-9/_-]*$/.test(returnPath)||returnPath.startsWith('//')) throw new Error('Invalid return destination.');
  if(!/^purehome-[a-z]{8}$/.test(integrationIdentifier)) throw new Error('Invalid integration identifier.');
  // The plan must be loaded from trusted storage, never supplied by the browser.
  const decision=checkoutStageDecision({state:plan.state,stage,quoteTotalCents:plan.quoteTotalCents});
  if(!decision.allowed) throw new Error('Payment stage is not due.');
  // Conservative staging minimum matches the existing verified webhook parser.
  if(decision.amountCents<100) throw new Error('Each payment stage must be at least one dollar.');
  const idempotencyKey=stageIdempotencyKey(plan.id,stage,plan.version);
  // Atomic reservation checks current plan revision, due state, and authorization.
  // A retry must reuse an existing reservation and identical parameters.
  const reservation=await reserve({planId:plan.id,stage,version:plan.version,idempotencyKey,amountCents:decision.amountCents});
  if(!reservation||reservation.ok!==true||reservation.idempotencyKey!==idempotencyKey||
     (reservation.sessionId!=null&&!/^cs_test_[A-Za-z0-9]+$/.test(reservation.sessionId))) throw new Error('Checkout reservation unavailable.');
  const params={mode:'payment',integration_identifier:integrationIdentifier,
    line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:decision.amountCents,
      product_data:{name:stage==='deposit'?'PureHome cleaning deposit (30%)':'PureHome final cleaning balance (70%)'}}}],
    success_url:origin.origin+returnPath+'?checkout=returned',
    cancel_url:origin.origin+returnPath+'?checkout=cancelled'};
  // Do not create a second session for an existing reservation.
  const session=reservation.sessionId
    ? await stripe.checkout.sessions.retrieve(reservation.sessionId)
    : await stripe.checkout.sessions.create(params,{idempotencyKey});
  const url=verifiedStripeCheckoutUrl(session?.url);
  if(session?.livemode!==false||!/^cs_test_[A-Za-z0-9]+$/.test(session.id)||session.mode!=='payment'||
     session.amount_total!==decision.amountCents||session.currency!=='usd'||session.status!=='open'||
     session.payment_status!=='unpaid'||!url||(reservation.sessionId&&session.id!==reservation.sessionId)) throw new Error('Sandbox checkout verification failed.');
  // Fail closed if the session cannot be associated with the payment plan.
  const saved=await persist({planId:plan.id,stage,version:plan.version,idempotencyKey,sessionId:session.id});
  if(saved?.ok!==true) throw new Error('Checkout could not be saved.');
  return {checkoutUrl:url,sessionId:session.id};
}
