'use strict';
function createMenuAuthentication({tokenMiddleware,client,subscription}){
  return(req,res,next)=>tokenMiddleware(req,res,async()=>{
    try{
      const user=(await client.execute({sql:'SELECT id,role,status FROM "User" WHERE id=?',args:[req.user.userId]})).rows[0];
      if(!user||user.status!=='Activo'||user.role!=='Admin')return res.status(403).json({error:'Acceso restringido a administradores activos'});
      if((await subscription.getStatus()).isExpired)return res.status(402).json({error:'La suscripción del sistema está vencida.'});
      req.user={userId:user.id,role:user.role};next();
    }catch{res.status(503).json({error:'No se pudo verificar el acceso a la carta'});}
  });
}
module.exports={createMenuAuthentication};
