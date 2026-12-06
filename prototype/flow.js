import {validateGuestQuoteDraft} from '../src/guest-quote-validation.js';
import {quoteDollarsToCents,splitCleaningPayment} from '../src/payment-split.js';
import {bookingReadiness} from '../src/booking-readiness.js';
export function requestQuote(form, photos, today) {
  const error=validateGuestQuoteDraft(form,today);
  if(error) throw new Error(error);
  if(!form.consent) throw new Error('Agree to contact about the quote.');
  return {form:{...form},photos:[...photos],state:'pending',payment:null};
}
export function advance(job, action, details={}) {
  if(!job) throw new Error('Submit a request first.');
  const {state}=job;
  if(action==='quote' && state==='pending'){
    const payment=splitCleaningPayment(quoteDollarsToCents(details.amount));
    return {...job,state:'quoted',payment};
  }
  if(action==='accept' && state==='quoted') return {...job,state:'awaiting_deposit'};
  if(action==='deposit' && state==='awaiting_deposit') return {...job,state:'deposit_paid'};
  if(action==='confirm' && state==='deposit_paid'){
    const ready=bookingReadiness({status:'accepted',quotedAmount:job.payment.totalCents/100,preferredDate:details.date,depositVerified:true,availabilityConfirmed:true,today:details.today});
    if(!ready.readyToConfirm) throw new Error('Choose a valid appointment date.');
    return {...job,state:'confirmed',date:details.date};
  }
  if(action==='complete' && state==='confirmed') return {...job,state:'completed'};
  if(action==='requestBalance' && state==='completed') return {...job,state:'awaiting_balance'};
  if(action==='balance' && state==='awaiting_balance') return {...job,state:'paid_in_full'};
  throw new Error('This action is not available at the current stage.');
}

// Demo ledger: amounts are derived from the immutable quote and workflow stage.
export function paymentSummary(job) {
  if (!job?.payment) return null;
  const { totalCents, depositCents, balanceCents } = job.payment;
  const depositPaid = ['deposit_paid','confirmed','completed','awaiting_balance','paid_in_full'].includes(job.state);
  const balancePaid = job.state === 'paid_in_full';
  const paidCents = (depositPaid ? depositCents : 0) + (balancePaid ? balanceCents : 0);
  return { totalCents, depositCents, balanceCents, depositPaid, balancePaid,
    paidCents, remainingCents: totalCents - paidCents,
    dueNowCents: job.state === 'awaiting_deposit' ? depositCents : job.state === 'awaiting_balance' ? balanceCents : 0 };
}
