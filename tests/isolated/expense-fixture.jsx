import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {Expenses} from '/src/Expenses.tsx';
 import {useExpenseQueue} from '/src/expenseQueue.ts';
 import '/src/style.css';
 const categories=['TAXI','FUEL','FOOD','AIRFARE','HOTEL','OTHER','MILEAGE'].map(code=>({code,label:code,active:true,calculation:code==='MILEAGE'?'mileage':'actual'}));
 window.operations=[];
 const db={auth:{getSession:async()=>({data:{session:{access_token:'synthetic'}}})},rpc:async(name,args)=>{
 window.operations.push([name,args]);
 if(name==='reserve_file_stage')return {data:'test-stage'};
 if(name==='run_expense_command'){window.sent=args;return {data:{id:'draft',revision:1}}}
 if(name==='read_expense_workspace')return {data:{categories,today:'2026-12-20',records:[],admin_approval:true,currency:'INR'}};
 if(args.p_kind==='rate')return {data:{rate:'5',calculation:'mileage'}};
 if(name==='field_workspace')return {data:{actor:'a',rows:[{id:'synthetic-plan',owner_id:'a',status:'Planned',account_id:'x',account_name:'Synthetic Clinic',details:{purpose:'Inspection'}}]}};
 return {data:[]}
 }};
 function App(){const queue=useExpenseQueue(db,'org','me');return React.createElement(Expenses,{db,organization:'org',membership:'me',queue})}
 document.getElementById('root').className='sales-shell';
 createRoot(document.getElementById('root')).render(React.createElement(App));
