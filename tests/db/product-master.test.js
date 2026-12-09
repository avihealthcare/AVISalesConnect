import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';


test('Product Master redacts confidential prices, enforces slabs and revokes unapproved literature', async () => {
  const db=new PGlite({extensions:{btree_gist}});
  const org=randomUUID(), other=randomUUID();
  const actors=Object.fromEntries(['admin','rep'].map(name=>[name,{user:randomUUID(),session:randomUUID()}]));
  try {
    await db.exec(`
      create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth;
      create table auth.users(id uuid primary key,email_confirmed_at timestamptz,encrypted_password text);
      create table auth.sessions(id uuid primary key,user_id uuid not null,aal text,not_after timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}')$$;
      grant usage on schema auth to authenticated,anon;
      create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text references storage.buckets(id),name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated,anon;
      grant select,insert on storage.objects to authenticated,anon;
    `);
    for(const file of (await readdir('supabase/migrations')).filter(file=>file.endsWith('.sql')).sort()) {
      await db.exec(await readFile('supabase/migrations/'+file,'utf8'));
    }
    const value=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0]??{})[0];
    await db.query("insert into public.organizations values ($1,'Synthetic AVI','Asia/Kolkata','INR',4),($2,'Synthetic Other','Asia/Kolkata','INR',4)",[org,other]);
    for(const id of Object.values(actors)){
      await db.query('insert into auth.users(id,email_confirmed_at) values ($1,now())',[id.user]);
      await db.query("insert into auth.sessions values ($1,$2,'aal1',null)",[id.session,id.user]);
    }
    actors.admin.member=await value('select private.provision_pilot_super_admin($1,$2,$3,$4)',[org,actors.admin.user,'Synthetic administrator',randomUUID()]);
    actors.rep.member=await value('select private.provision_intake_staff($1,$2,$3,null,$4)',[org,actors.rep.user,'Synthetic sales rep',randomUUID()]);
    const role=await value("insert into public.roles(organization_id,code,name) values($1,'catalogue_read_fixture','Catalogue reader') returning id",[org]);
    await db.query("insert into public.role_permissions values($1,$2,'product.read')",[org,role]);
    await db.query('insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values ($1,$2,$3,now())',[org,actors.rep.member,role]);
    async function as(name){
      const a=actors[name];
      await db.exec('reset role; set role authenticated');
      await value("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[a.user,JSON.stringify({aal:'aal1',session_id:a.session})]);
    }
    const command=(action,payload,key=randomUUID())=>value('select public.product_command($1,$2,$3,$4)',[org,action,key,payload]);
    const detail=(id,tenant=org)=>value("select public.product_catalogue($1,'{}',$2)",[tenant,id]);
    const approved={id:randomUUID(),name:'Synthetic brochure',kind:'Brochure',url:'https://example.invalid/docs/brochure.pdf',is_approved_for_sharing:true};
    const draft={...approved,id:randomUUID(),name:'Synthetic draft',url:'https://example.invalid/docs/draft.pdf',is_approved_for_sharing:false};
    const product={product_code:'SYN-VENT',product_name:'Synthetic ventilator',product_category:'Synthetic medical devices',model_number:'SYN-V1',
      currency:'INR',standard_selling_price:'500.00',min_authorised_selling_price:'280.00',hsn_code:'90189099',gst_rate:12,
      technical_specifications:[{name:'Synthetic specification',value:'Fixture value'}],
      documents:[approved,draft],photographs:[{url:'https://example.invalid/photo.webp',primary:true,alt:'Synthetic device'}]};
    await as('admin');
    const {id}=await command('save_product',product);
    assert.equal((await detail(id)).product.documents.length,2);
    const hospital=(await command('save_list',{name:'Synthetic hospital list',kind:'Hospital',currency:'INR'})).id;
    const distributor=(await command('save_list',{name:'Synthetic confidential dealer list',kind:'Distributor',currency:'INR'})).id;
    const slab={product_id:id,price_list_id:hospital,min_quantity:1,max_quantity:2,unit_price:'410.00',discount_percentage:5,effective_from:'2026-01-01'};
    await command('save_tier',slab);
    await command('save_tier',{...slab,min_quantity:3,max_quantity:null,unit_price:385});
    const second=(await command('save_product',{...product,product_code:'SYN-ALPHA',product_name:'Synthetic alpha'})).id;
    await command('save_tier',{...slab,product_id:second,unit_price:450});
    const listing = query => value('select public.product_catalogue($1,$2)',[org,query]);
    const selected=(await listing({price_list:hospital,sort:'price',direction:'asc'})).rows;
    assert.deepEqual(selected.map(row=>[row.id,row.starting_price,row.starting_currency]),[[id,385,'INR'],[second,450,'INR']]);
    assert.equal((await listing({price_list:hospital,sort:'price',direction:'desc',offset:1})).rows[0].id,id);
    assert.equal((await listing({sort:'sku'})).rows[0].id,second);

    await assert.rejects(command('save_tier',{...slab,min_quantity:2,max_quantity:4}),{code:'PT409'});
    await assert.rejects(command('save_tier',{...slab,min_quantity:3,max_quantity:5,unit_price:290,discount_percentage:10}),/below the authorised floor/i);
    await command('save_tier',{...slab,price_list_id:distributor,max_quantity:null});
    await as('rep');
    const record=await detail(id);
    assert.equal(Object.hasOwn(record.product,'min_authorised_selling_price'),false);
    assert.equal(record.price_lists.some(list=>list.id===distributor),false);
    assert.equal(record.tiers.length,2);
    await assert.rejects(listing({price_list:distributor,sort:'price'}),{code:'42501'});
    assert.deepEqual(record.product.documents.map(d=>d.id),[approved.id]);
    assert.equal(record.product.brochure_url,approved.url);
    await assert.rejects(detail(id,other),{code:'42501'});
    await assert.rejects(command('export',{}),{code:'42501'});
    await assert.rejects(command('share',{product_id:id,document_id:draft.id,channel:'Email'}),{code:'42501'});
    const shareKey=randomUUID(),payload={product_id:id,document_id:approved.id,channel:'WhatsApp'};
    const share=await command('share',payload,shareKey);
    assert.deepEqual(await command('share',payload,shareKey),share);
    await db.exec('reset role; set role anon');
    const redeemed=await value('select public.redeem_product_literature($1)',[share.token]);
    assert.equal(redeemed.url,approved.url);
    assert.equal(await value('select public.redeem_product_literature($1)',['0'.repeat(64)]),null);
    await assert.rejects(db.query('select public.product_catalogue($1)',[org]),{code:'42501'});
    await as('admin');
    await command('access',{membership_id:actors.rep.member,can_view_min_selling_price:true,can_view_distributor_prices:true,can_share_product_docs:false});
    await as('rep');
    assert.equal((await detail(id)).product.min_authorised_selling_price,280);
    assert.equal((await detail(id)).tiers.length,3);
    await assert.rejects(command('share',payload),{code:'42501'});
    await as('admin');
    const reserve=(target,name,mime)=>value("select public.reserve_file_stage($1,$2,$3,$4,'business_document',$5,42)",[org,target,randomUUID(),name,mime]);
    const pdf=await reserve(id,'synthetic-specifications.pdf','application/pdf');
    const photo=await reserve(id,'synthetic-device.tiff','image/tiff');
    const otherPdf=await reserve(second,'synthetic-other.pdf','application/pdf');
    const spec={id:randomUUID(),name:'Synthetic specs PDF',kind:'Technical Specifications',file_id:pdf,is_approved_for_sharing:true};
    const denied={...spec,id:randomUUID(),name:'Synthetic Admin-only PDF',file_id:otherPdf,is_approved_for_sharing:false};
    await assert.rejects(command('save_product',{...product,id,version:1,documents:[spec]}),/validated attachment/i);
    await db.exec('reset role');
    for(const stage of [pdf,photo,otherPdf]){
      await db.query("insert into private.file_upload_objects(stage_id,sha256,stored_at,format_validated_at) values($1,$2,now(),now())",[stage,'a'.repeat(64)]);
    }
    await as('admin');
    await assert.rejects(command('save_product',{...product,id,version:1,documents:[denied]}),/validated attachment/i);
    await assert.rejects(command('save_product',{...product,id,version:1,photographs:[{file_id:pdf,primary:true}]}),/validated attachment/i);
    await command('save_product',{...product,id,version:1,documents:[approved,spec],photographs:[{file_id:photo,primary:true}]});
    assert.equal((await detail(id)).product.photographs[0].mime,'image/tiff');
    await assert.rejects(command('share',{product_id:id,document_id:spec.id,channel:'Email'}),{code:'42501'});
    await as('rep');
    assert.deepEqual((await detail(id)).product.documents.map(d=>d.id),[approved.id,spec.id]);
    await assert.rejects(reserve(id,'synthetic-rep.pdf','application/pdf'),{code:'42501'});
    await db.exec('reset role');
    const lookup=(actor,stage)=>value('select private.file_worker_lookup($1,$2,$3,true)',[actor.user,actor.session,stage]);
    assert.equal((await lookup(actors.rep,pdf)).mime,'application/pdf');
    await assert.rejects(lookup(actors.rep,otherPdf),/File unavailable/);
    await as('admin');
    await command('save_product',{...product,id,version:2,status:'Discontinued'});
    await db.exec('reset role');
    await assert.rejects(lookup(actors.admin,pdf),/File unavailable/);
    await as('admin');
    assert.equal(await value('select public.redeem_product_literature($1)',[share.token]),null);
    await assert.rejects(command('share',payload),{code:'42501'});
    for(const retired of ['equipment','quotation','financial_reference','target']){
      await assert.rejects(db.query('select public.read_sales_field($1,$2)',[org,retired]),{code:'42501'});
    }
    assert.equal((await command('import',{rows:[{...product,product_code:'SYN-SECOND'}]})).imported,1);
    assert.equal((await command('export',{})).length,3);
  } finally {await db.close();}
});
