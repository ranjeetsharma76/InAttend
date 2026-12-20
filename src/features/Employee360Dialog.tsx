import type {Employee360Tab,Master,ModalAction,Site} from './employee360/types';
import {Employee360Shell} from './employees/profile360/Employee360Shell';

export type {Employee360Tab,ModalAction};

export function Employee360Dialog(props:{
  id:string|null;
  initialAction:ModalAction;
  initialTab?:Employee360Tab;
  onClose:()=>void;
  onChanged:()=>void;
  sites:Site[];
  masters:Master[];
}){
  return <Employee360Shell {...props}/>;
}
