import type { ButtonHTMLAttributes } from 'react';
export function Button({className='',variant='primary',...props}:ButtonHTMLAttributes<HTMLButtonElement>&{variant?:'primary'|'secondary'|'ghost'|'danger'}){return <button data-slot="button" className={`btn btn-${variant} ${className}`} {...props}/>;}
