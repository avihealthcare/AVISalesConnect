import {Children,isValidElement,useRef,useState,type ReactNode} from 'react';

type Option={value?:string|number;disabled?:boolean;children?:ReactNode};

export function ExpenseChoice({label,children,value,onChange,name,required,disabled}:{
  label:string;children:ReactNode;value?:string;onChange?:(value:string)=>void;name?:string;required?:boolean;disabled?:boolean;
}) {
  const [local,setLocal]=useState('');
  const [expanded,setExpanded]=useState(false);
  const [query,setQuery]=useState('');
  const trigger=useRef<HTMLButtonElement>(null);
  const choices=Children.toArray(children).flatMap(child=>isValidElement<Option>(child)&&child.type==='option'?
    [{value:String(child.props.value??child.props.children??''),label:child.props.children,disabled:child.props.disabled}]:[]);
  const selected=value??local;
  const short=choices.length<=6;
  const selectedLabel=choices.find(choice=>choice.value===selected)?.label;
  function choose(next:string) {
    setLocal(next);onChange?.(next);setExpanded(false);setQuery('');
    if(!short)trigger.current?.focus();
  }

  return <fieldset className="expense-choice" disabled={disabled}>
    <legend>{label}</legend>
    <input className="expense-choice-value" tabIndex={-1} aria-hidden="true" name={name} value={selected} required={required}
      onChange={()=>{}} onInvalid={event=>{
        event.preventDefault();
        if(short)event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
        else {setExpanded(true);trigger.current?.focus();}
      }}/>
    {short?<div className="expense-choice-pills">
      {choices.filter(choice=>choice.value!==''||!required).map(choice=><button key={choice.value} type="button"
        className="secondary" disabled={choice.disabled} aria-pressed={selected===choice.value}
        onClick={()=>choose(choice.value)}>{choice.label}</button>)}
    </div>:<>
      <button ref={trigger} type="button" className="secondary expense-picker-trigger" aria-label={label}
        aria-expanded={expanded} onClick={()=>{setExpanded(value=>!value);setQuery('');}}>
        {selectedLabel??'Choose '+label.toLowerCase()}
      </button>
      {expanded&&<div className="expense-picker-options" onKeyDown={event=>{
        if(event.key==='Escape'){event.stopPropagation();setExpanded(false);trigger.current?.focus();}
      }}>
        <input type="search" value={query} aria-label={'Search '+label.toLowerCase()} onChange={event=>setQuery(event.target.value)}/>
        {choices.filter(choice=>(!required||choice.value!=='')&&String(choice.label).toLowerCase().includes(query.trim().toLowerCase()))
          .map(choice=><button key={choice.value} type="button" className="secondary" disabled={choice.disabled}
            aria-pressed={selected===choice.value} onClick={()=>choose(choice.value)}>{choice.label}</button>)}
      </div>}
    </>}
  </fieldset>;
}
