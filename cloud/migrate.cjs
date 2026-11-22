'use strict';
// Run once after stopping local writers. Connection secrets remain in ignored env files.
const path=require('node:path');const fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const {getRepository,tables}=require('./state.cjs');
async function main(){
  process.loadEnvFile(path.join(__dirname,'.env.database'));
  const source=path.join(__dirname,'../telegram/dados/agenda.sqlite');
  const db=new DatabaseSync(source,{readOnly:true});
  db.exec('BEGIN');
  const present=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
  const data={};for(const table of tables)if(present.has(table))data[table]=db.prepare('SELECT * FROM '+table).all();
  db.exec('COMMIT');db.close();
  const backup=path.join(__dirname,'../admin/dados/pre-cloud-backup.json');fs.mkdirSync(path.dirname(backup),{recursive:true});fs.writeFileSync(backup,JSON.stringify(data));
  const repo=getRepository();await repo.init();const client=await repo.pool.connect();
  try{
    await client.query('BEGIN');
    await client.query("INSERT INTO salvacut_state(name) VALUES ('live') ON CONFLICT DO NOTHING");
    const current=(await client.query("SELECT data FROM salvacut_state WHERE name='live' FOR UPDATE")).rows[0].data;
    if((current.customers?.length||0)||(current.bookings?.length||0)||(current.appointment_details?.length||0))throw new Error('O banco remoto já possui dados. Importação cancelada para evitar sobrescrita.');
    await client.query("UPDATE salvacut_state SET data=$1::jsonb,revision=revision+1,updated_at=now() WHERE name='live'",[JSON.stringify(data)]);
    await client.query('COMMIT');console.log(JSON.stringify({migracaoConcluida:true,clientes:data.customers?.length||0,atendimentos:data.appointment_details?.length||0,bloqueios:data.availability_blocks?.length||0}));
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();await repo.pool.end();}
}
if(require.main===module)main().catch(()=>{console.error('Migração não concluída. Banco remoto preservado; confira conexão e dados existentes.');process.exitCode=1});
