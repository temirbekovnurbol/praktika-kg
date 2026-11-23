'use client';
import {useEffect,useId,useRef,type ReactNode} from 'react';
let locks=0,previousOverflow='';
export function Modal({title,close,children,full=false,busy=false,wide=false}:{title:string;close:()=>void;children:ReactNode;full?:boolean;busy?:boolean;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null),heading=useId();
 useEffect(()=>{
  const element=ref.current;if(!element)return;
  if(locks++===0){previousOverflow=document.body.style.overflow;document.body.style.overflow='hidden';}
  if(!element.open)element.showModal();
  return()=>{if(element.open)element.close();if(--locks===0)document.body.style.overflow=previousOverflow;};
 },[]);
 return <dialog ref={ref} className={full?'modal modal-full':wide?'modal modal-wide':'modal'} aria-labelledby={heading} aria-busy={busy} onCancel={event=>{event.preventDefault();if(!busy)close();}}><div className="modal-heading"><h2 id={heading}>{title}</h2><button type="button" className="icon-button" aria-label="Закрыть" disabled={busy} onClick={close}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"/></svg></button></div>{children}</dialog>;
}
